import { basename, resolve } from "node:path";
import { protectLocalApi } from "./api-origin";
import { requestError } from "./api-limits";
import { RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_MAX_TOKENS, RUNAI_KEEP_ALIVE_MS, RUNAI_REQUEST_TIMEOUT_MS } from "./config";
import { listInstalledModels, isModelFilePresent } from "./db";
import {
  getInferenceQueueSnapshot, getLoadedModelPath, getModelMemoryUsage, queueInference,
  runLlamaChatStreamWithSegments, unloadModel, warmupModel,
} from "./llamacpp";
import { extractInferenceParams, type ChatCompletionRequest } from "./openai";
import { runtimeSocket, type RuntimeStatus } from "./runtime-socket";

const tokenLimit = Math.min(RUNAI_DEFAULT_MAX_TOKENS, RUNAI_CONTEXT_SIZE);

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Local inference failed.";
}

function chatStream(body: ChatCompletionRequest & { noThink?: boolean }, modelPath: string, connection: AbortSignal): Response {
  const params = { ...extractInferenceParams(body, tokenLimit), noThink: body.noThink === true };
  const encoder = new TextEncoder();
  const cancelled = new AbortController();
  const disconnected = AbortSignal.any([connection, cancelled.signal]);
  const signal = AbortSignal.any([disconnected, AbortSignal.timeout(RUNAI_REQUEST_TIMEOUT_MS)]);
  const stream = new ReadableStream<Uint8Array>({
    cancel() { cancelled.abort(); },
    async start(controller) {
      const send = (data: unknown) => {
        if (disconnected.aborted || controller.desiredSize === null) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(data) + "\n"));
        } catch {
          // A pipe can close between the disconnect check and the write.
          cancelled.abort();
        }
      };
      try {
        const usage = await queueInference(() => runLlamaChatStreamWithSegments(
          { modelPath, messages: body.messages, params, signal },
          chunk => send({ chunk }),
        ), signal);
        send({ usage });
      } catch (error) {
        send({ error: errorMessage(error) });
      } finally {
        if (!disconnected.aborted && controller.desiredSize !== null) controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson" } });
}

export function startRuntimeSocket(port: number, defaultPath: string, key?: string) {
  function status(): RuntimeStatus {
    const path = getLoadedModelPath();
    const { activeRequests, queuedRequests } = getInferenceQueueSnapshot();
    return {
      port, pid: process.pid, model: path && basename(path).replace(/\.gguf$/i, ""),
      path, defaultPath, memory: getModelMemoryUsage(), contextSize: RUNAI_CONTEXT_SIZE, maxTokens: tokenLimit,
      keepAliveSeconds: RUNAI_KEEP_ALIVE_MS / 1000, activeRequests, queuedRequests,
    };
  }

  return Bun.serve({
    unix: runtimeSocket(port, process.pid, true),
    idleTimeout: 0,
    maxRequestBodySize: 1024 * 1024,
    fetch: protectLocalApi(port, "", key)(async request => {
      const action = new URL(request.url).pathname;
      if (request.method === "GET" && action === "/status") return Response.json(status());
      if (request.method !== "POST" || !["/load", "/unload", "/chat"].includes(action)) {
        return new Response(null, { status: 404 });
      }
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(RUNAI_REQUEST_TIMEOUT_MS)]);
      try {
        if (action === "/unload") {
          await queueInference(unloadModel, signal);
        } else {
          const body = await request.json() as ChatCompletionRequest;
          const path = body?.model;
          if (!path || typeof path !== "string" ||
              (path !== defaultPath && !listInstalledModels().some(item => resolve(item.path) === path)) ||
              !isModelFilePresent(path)) {
            throw new Error("This model is not registered with the running API. Check `runai list` or restart with --model.");
          }
          if (action === "/chat") {
            const invalid = requestError(body, "messages");
            if (invalid) throw new Error(invalid);
            return chatStream(body, path, request.signal);
          }
          await queueInference(() => warmupModel(path), signal);
        }
        return Response.json(status());
      } catch (error) {
        return Response.json({ error: errorMessage(error) }, { status: signal.aborted ? 504 : 400 });
      }
    }),
  });
}
