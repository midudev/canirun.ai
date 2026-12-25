import { expect, test } from "bun:test";
import { inferenceFailure, requestError } from "../src/api-limits";
import { RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_MAX_TOKENS } from "../src/config";

test("accepts text chat, completions and embedding batches", () => {
  expect(requestError({ messages: [{ role: "user", content: "Hi" }], stream: true }, "messages")).toBeNull();
  expect(requestError({ prompt: ["a", "b"], max_tokens: 1, stop: ["end"] }, "prompt")).toBeNull();
  expect(requestError({ input: Array(128).fill("a") }, "input")).toBeNull();
});

test("validates request shape, batch size and the configured token budget", () => {
  const max = Math.min(RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_MAX_TOKENS);
  expect(requestError({ prompt: "x", max_tokens: max }, "prompt")).toBeNull();
  for (const value of [0, 0.5, max + 1, "1"]) {
    expect(requestError({ prompt: "x", max_tokens: value }, "prompt")).toMatch(/max_tokens/);
  }
  expect(requestError(null, "prompt")).toBeTruthy();
  expect(requestError({ prompt: 42 }, "prompt")).toBeTruthy();
  expect(requestError({ prompt: "x", stop: [0] }, "prompt")).toBeTruthy();
  expect(requestError({ input: Array(129).fill("a") }, "input")).toBeTruthy();
  expect(requestError({ messages: [{ role: "user", content: {} }] }, "messages")).toBeTruthy();
});

test("returns only public errors and distinguishes overload from deadlines", () => {
  const { signal } = new AbortController();
  const error = new Error("/private/models/file.gguf");
  expect(inferenceFailure(error, signal)).toEqual({ status: 500, message: "Inference failed" });
  expect(inferenceFailure(new Error("overloaded"), signal).status).toBe(429);
  expect(inferenceFailure(error, AbortSignal.abort()).status).toBe(504);
});
