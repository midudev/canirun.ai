import { basename } from "node:path";
import { parseArgs } from "node:util";
import { portNumber, positiveInteger } from "../args";
import { resolveChatModel, stripGguf } from "../cli-utils";
import { RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_MAX_TOKENS, RUNAI_DEFAULT_MODEL, RUNAI_REQUEST_TIMEOUT_MS } from "../config";
import { queueInference, runLlamaChatStreamWithSegments, unloadModel, type LlamaStreamChunk } from "../llamacpp";
import { runningRuntime, runtimeClient } from "../runtime-client";
import { plainText } from "../terminal";
import type { ChatMessage } from "../types";
import { ensureDaemon } from "./daemon";

async function readInput(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of Bun.stdin.stream()) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error("Input exceeds 1 MiB. Pipe a smaller selection.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

export async function handleAsk(args: string[], command: "ask" | "chat" = "ask"): Promise<void> {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      model: { type: "string", short: "m" }, port: { type: "string" },
      system: { type: "string" }, temperature: { type: "string" },
      "max-tokens": { type: "string" }, "no-think": { type: "boolean" },
      stats: { type: "boolean" }, json: { type: "boolean" }, standalone: { type: "boolean" },
    },
  });
  const port = portNumber(values.port);
  const limit = Math.min(RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_MAX_TOKENS);
  const requested = values["max-tokens"] === undefined ? undefined : positiveInteger(values["max-tokens"], "max-tokens", limit);
  if (requested && requested > limit) throw new Error(`--max-tokens is limited to ${limit}.`);
  const temperature = Number(values.temperature ?? 0.7);
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) throw new Error("--temperature must be between 0 and 2.");
  const question = command === "ask" ? positionals.join(" ").trim() : "";
  const input = [question, await readInput()].filter(Boolean).join("\n\n");
  if (!input) throw new Error('Provide a question with `runai ask "Hello"` or pipe text into `runai ask`.');
  const messages: ChatMessage[] = [];
  if (values.system) messages.push({ role: "system", content: values.system });
  messages.push({ role: "user", content: input });

  let runtime = values.standalone ? null : await runningRuntime(port);
  const explicit = values.model || (command === "chat" && positionals.join(" ")) || RUNAI_DEFAULT_MODEL;
  const active = await runtime?.status();
  const maxTokens = requested ?? Math.min(limit, active?.maxTokens ?? limit);
  if (active && maxTokens > active.maxTokens) throw new Error(`The running API limits --max-tokens to ${active.maxTokens}.`);
  const modelPath = explicit ? await resolveChatModel(["--model", explicit])
    : active?.path ?? active?.defaultPath ?? await resolveChatModel(["--json"]);
  if (!modelPath) return;
  if (!values.standalone && !runtime && process.env.RUNAI_AUTO_SERVE === "1") {
    runtime = runtimeClient(port, await ensureDaemon(modelPath, port));
  }

  const model = stripGguf(basename(modelPath));
  const started = performance.now();
  let firstTokenMs: number | undefined;
  let text = "";
  const onChunk = (chunk: LlamaStreamChunk) => {
    if (chunk.segmentType === "thought" || !chunk.text) return;
    const value = text ? chunk.text : chunk.text.trimStart();
    if (!value) return;
    firstTokenMs ??= Math.round(performance.now() - started);
    text += value;
    if (!values.json) process.stdout.write(plainText(value));
  };
  const signal = AbortSignal.timeout(RUNAI_REQUEST_TIMEOUT_MS);
  const options = { modelPath, messages, params: { maxTokens, temperature, noThink: values["no-think"] }, signal };
  try {
    const usage = runtime
      ? await runtime.chat(options, onChunk)
      : await queueInference(() => runLlamaChatStreamWithSegments(options, onChunk), signal);
    const elapsedMs = Math.max(1, Math.round(performance.now() - started));
    if (!text.trim()) throw new Error("No visible answer. Try --no-think or increase --max-tokens.");
    const tokensPerSec = Math.round(usage.completionTokens * 10000 / elapsedMs) / 10;
    if (values.json) {
      console.log(JSON.stringify({ model, text: text.trimEnd(), usage, firstTokenMs, elapsedMs, tokensPerSec }));
    } else if (!text.endsWith("\n")) console.log();
    if (values.stats) console.error(`${model} · ${usage.completionTokens} tokens · ${tokensPerSec} tok/s · first output ${firstTokenMs} ms · ${elapsedMs} ms total`);
  } finally {
    if (!runtime) await unloadModel();
  }
}
