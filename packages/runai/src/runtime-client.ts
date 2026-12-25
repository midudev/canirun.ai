import { RUNAI_DEFAULT_PORT, RUNAI_REQUEST_TIMEOUT_MS } from "./config";
import { getApiServerIdentity, type ApiServerIdentity } from "./process-manager";
import { runtimeSocket, type RuntimeStatus } from "./runtime-socket";
import type { LlamaChatOptions, LlamaStreamChunk, PersistentChatSession } from "./llamacpp";
import type { ChatMessage } from "./types";

type TokenUsage = { promptTokens: number; completionTokens: number };
type StreamEvent = { chunk: LlamaStreamChunk } | { error: string } | { usage: TokenUsage };

export async function readRuntimeStream(
  stream: ReadableStream<Uint8Array>,
  onChunk: (chunk: LlamaStreamChunk) => void,
): Promise<TokenUsage> {
  const decoder = new TextDecoder();
  let buffer = "";
  let usage: TokenUsage | undefined;
  for await (const bytes of stream) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      const event = JSON.parse(line) as StreamEvent;
      if ("error" in event) throw new Error(event.error);
      if ("usage" in event) usage = event.usage;
      if ("chunk" in event) onChunk(event.chunk);
    }
  }
  if (!usage || buffer) throw new Error("Local runtime disconnected before completing the reply.");
  return usage;
}

export function runtimeClient(port: number, identity: ApiServerIdentity) {
  const unix = runtimeSocket(port, identity.pid);
  const key = process.env.RUNAI_API_KEY;
  if (identity.requiresKey && !key) throw new Error("Set RUNAI_API_KEY to use the running API.");
  async function request(action: string, body?: object, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(RUNAI_REQUEST_TIMEOUT_MS);
    const response = await fetch(`http://127.0.0.1:${port}/${action}`, {
      unix,
      redirect: "error",
      method: body ? "POST" : "GET",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: {
        "Content-Type": "application/json",
        ...(identity.requiresKey ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: body && JSON.stringify(body),
    });
    if (response.status === 401) throw new Error("Invalid RUNAI_API_KEY for the running API.");
    if (response.status === 413) throw new Error("Input exceeds the local API limit of 1 MiB.");
    if (!response.ok) {
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(payload?.error || `Runtime request failed (${response.status}).`);
    }
    return response;
  }

  return {
    status: async () => (await request("status")).json() as Promise<RuntimeStatus>,
    load: async (model: string) => (await request("load", { model })).json() as Promise<RuntimeStatus>,
    unload: async () => (await request("unload", {})).json() as Promise<RuntimeStatus>,
    async chat(options: LlamaChatOptions, onChunk: (chunk: LlamaStreamChunk) => void) {
      const { modelPath, messages, params, signal } = options;
      const response = await request("chat", {
        model: modelPath, messages, temperature: params.temperature, max_tokens: params.maxTokens,
        seed: params.seed, noThink: params.noThink,
      }, signal);
      if (!response.body) throw new Error("Missing runtime response.");
      return readRuntimeStream(response.body, onChunk);
    },
  };
}

export type RuntimeClient = ReturnType<typeof runtimeClient>;

// Keep conversation history in the calling terminal only. An API request or a
// second chat may take over the shared context between two prompts.
export function runtimeChatSession(client: RuntimeClient, modelPath: string, tokenLimit?: number): PersistentChatSession {
  const history: ChatMessage[] = [];
  return {
    async prompt(content, params, onChunk, signal) {
      const message: ChatMessage = { role: "user", content };
      let text = "";
      const maxTokens = tokenLimit && params.maxTokens ? Math.min(tokenLimit, params.maxTokens) : params.maxTokens;
      const { completionTokens } = await client.chat(
        { modelPath, messages: [...history, message], params: { ...params, maxTokens }, signal },
        chunk => {
          if (chunk.segmentType !== "thought") text += chunk.text;
          onChunk(chunk);
        },
      );
      signal?.throwIfAborted();
      if (text.trim()) {
        history.push(message, { role: "assistant", content: text });
        if (history.length > 1022) history.splice(0, 2);
      }
      return { text, completionTokens };
    },
    clear() { history.length = 0; },
    async dispose() { history.length = 0; },
  };
}

export async function runningRuntime(port = RUNAI_DEFAULT_PORT): Promise<RuntimeClient | null> {
  const identity = await getApiServerIdentity(port);
  return identity && runtimeClient(port, identity);
}
