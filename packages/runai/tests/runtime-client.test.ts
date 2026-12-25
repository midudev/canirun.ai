import { expect, test } from "bun:test";
import { readRuntimeStream, runtimeChatSession, type RuntimeClient } from "../src/runtime-client";
import type { ChatMessage } from "../src/types";
import { buildPromptOptions } from "../src/llamacpp";
import { cliFixture } from "./cli-fixture";

const usage = { completionTokens: 2, promptTokens: 1 };

function bytes(text: string) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const n of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(n));
      controller.close();
    },
  });
}

test("decodes streaming replies across UTF-8 and JSON boundaries and requires a complete response", async () => {
  const part = JSON.stringify({ chunk: { text: "mañana 🌊", segmentType: "main" } }) + "\n";
  let text = "";
  expect(await readRuntimeStream(bytes(part + JSON.stringify({ usage }) + "\n"), c => { text += c.text; })).toEqual(usage);
  expect(text).toBe("mañana 🌊");
  await expect(readRuntimeStream(bytes(part), () => {})).rejects.toThrow("disconnected");
  await expect(readRuntimeStream(bytes('{"error":"Queue full"}\n'), () => {})).rejects.toThrow("Queue full");
});

test("isolates chat history, excludes thoughts and discards cancelled turns", async () => {
  const sent: ChatMessage[][] = [];
  const chat: RuntimeClient["chat"] = async (request, onChunk) => {
    sent.push(request.messages);
    onChunk({ text: "private", segmentType: "thought" });
    onChunk({ text: "visible", segmentType: "main" });
    return usage;
  };
  const client = { chat } as RuntimeClient;
  const first = runtimeChatSession(client, "a");
  const second = runtimeChatSession(client, "a");
  expect((await first.prompt("one", {}, () => {})).text).toBe("visible");
  await second.prompt("other", {}, () => {});
  expect(sent[1]).toHaveLength(1);
  await expect(first.prompt("abort", {}, () => {}, AbortSignal.abort())).rejects.toThrow();
  await first.prompt("next", {}, () => {});
  expect(sent[3]?.map(m => m.content)).toEqual(["one", "visible", "next"]);
  first.clear();
  await first.prompt("fresh", {}, () => {});
  expect(sent[4]).toHaveLength(1);
  expect(buildPromptOptions({ noThink: true, maxTokens: 42 })).toMatchObject({ budgets: { thoughtTokens: 0 } });
});

test("the interactive client respects a smaller server budget", async () => {
  const client = {
    async chat(options: Parameters<RuntimeClient["chat"]>[0]) {
      expect(options.params.maxTokens).toBe(32);
      return usage;
    },
  } as RuntimeClient;
  await runtimeChatSession(client, "local", 32).prompt("hello", { maxTokens: 2048 }, () => {});
});

test("headless chat errors are nonzero and do not install anything", () => {
  using cli = cliFixture();
  for (const args of [
    ["ask", "--standalone"], ["ask", "--no-such-option"], ["ask", "--max-tokens", "0"],
    ["bench", "--rounds", "0"], ["bench", "--rounds", "999"],
    ["load", "missing", "--json"], ["ps", "--port", "65536"],
  ]) {
    expect(cli.run(args).status).toBe(1);
  }
  const piped = cli.run(["ask", "--standalone", "--json", "--model", "unknown"], "Summarize this");
  expect(piped.status).toBe(1);
  expect(piped.stderr).toContain("not installed");
  expect(piped.stdout).toBe("");
  expect(JSON.parse(cli.run(["list", "--json"]).stdout).models).toEqual([]);
});

test("the API probe sends neither credentials nor prompts to an unrelated TCP listener", async () => {
  using cli = cliFixture();
  const requests: string[] = [];
  const fakeApi = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch(req) {
      requests.push(req.method, new URL(req.url).pathname, req.headers.get("authorization") ?? "");
      return Response.json({ ok: true, pid: process.pid, service: "runai" });
    },
  });
  try {
    const child = Bun.spawn([process.execPath, import.meta.dir + "/../src/cli.ts", "ask", "private prompt"], {
      env: { ...cli.env, RUNAI_API_KEY: "test-only-private-value", RUNAI_PORT: String(fakeApi.port) },
      stdin: "ignore", stdout: "pipe", stderr: "pipe",
    });
    expect(await child.exited).toBe(1);
    expect(requests).toEqual(["GET", "/health", ""]);
    expect(await child.stdout.text()).toBe("");
    expect(await child.stderr.text()).not.toContain("test-only-private-value");
  } finally { await fakeApi.stop(true); }
});
