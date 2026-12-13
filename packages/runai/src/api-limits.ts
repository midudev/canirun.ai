import { RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_MAX_TOKENS } from "./config";

type Endpoint = "messages" | "prompt" | "input";
const roles = new Set(["system", "user", "assistant"]);

function strings(value: unknown, limit: number): value is string | string[] {
  return typeof value === "string" ||
    (Array.isArray(value) && value.length > 0 && value.length <= limit && value.every(v => typeof v === "string"));
}

export function requestError(body: unknown, field: Endpoint): string | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "Expected a JSON object";
  const data = body as Record<string, unknown>;
  if (data.model !== undefined && (typeof data.model !== "string" || data.model.length > 512)) return "Invalid model";
  if (data.stream !== undefined && typeof data.stream !== "boolean") return "Invalid stream flag";

  if (field === "messages") {
    const messages = data.messages;
    if (!Array.isArray(messages) || !messages.length || messages.length > 1024 ||
        messages.some(m => !m || !roles.has(m.role) || typeof m.content !== "string") ||
        messages.at(-1).role !== "user") {
      return "Expected 1–1024 text messages ending with a user message";
    }
  } else if (!strings(data[field], 128)) {
    return "Expected a string or 1–128 strings";
  }
  if (field === "input") return null;
  const max = data.max_tokens;
  const limit = Math.min(RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_MAX_TOKENS);
  if (max !== undefined && (typeof max !== "number" || !Number.isSafeInteger(max) || max < 1 || max > limit)) {
    return `max_tokens must be an integer from 1 to ${limit}`;
  }
  if (data.stop != null && (!strings(data.stop, 16) || [data.stop].flat().some(s => !s.length || s.length > 1024))) {
    return "Expected up to 16 non-empty stop strings of at most 1024 characters";
  }
  for (const key of ["temperature", "top_p", "top_k", "seed", "repeat_penalty", "frequency_penalty", "presence_penalty"]) {
    if (data[key] != null && !Number.isFinite(data[key])) return `Invalid ${key}`;
  }
  return null;
}

export function inferenceFailure(error: unknown, signal: AbortSignal) {
  if (signal.aborted) return { status: 504, message: "Request cancelled or timed out" };
  if (error instanceof Error && error.message.includes("overloaded")) {
    return { status: 429, message: "Server is overloaded. Try again later." };
  }
  return { status: 500, message: "Inference failed" };
}
