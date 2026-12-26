import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startRuntimeSocket } from "../src/runtime-server";
import { localApiKey } from "../src/api-key";
import { runtimeSocket } from "../src/runtime-socket";
import { runtimeClient } from "../src/runtime-client";
import { saveBenchmark, measuredSpeeds, closeDb } from "../src/db";
import type { CliHardwareInfo } from "../src/types";

let home: string;
let model: string | null;
let path: string;
const port = 31422;
const identity = { pid: process.pid, requiresKey: true };

vi.mock("../src/config", async (original) => ({
  ...await original<typeof import("../src/config")>(),
  get RUNAI_HOME_DIR() { return home; },
  get RUNAI_DB_PATH() { return join(home, "models.db"); },
}));
vi.mock("../src/llamacpp", () => ({
  getLoadedModelPath: () => model,
  getModelMemoryUsage: () => null,
  getInferenceQueueSnapshot: () => ({ activeRequests: 0, queuedRequests: 0 }),
  warmupModel: async (target: string) => { model = target; },
  unloadModel: async () => { model = null; },
  queueInference: (work: () => Promise<unknown>) => work(),
  runLlamaChatStreamWithSegments: async (
    { signal }: { signal: AbortSignal }, send: (chunk: { text: string; segmentType: "main" }) => void,
  ) => {
    send({ text: "test", segmentType: "main" });
    await Bun.sleep(20);
    signal.throwIfAborted();
    send({ text: " done", segmentType: "main" });
    return { completionTokens: 2, promptTokens: 1 };
  },
}));

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "runai-"));
  path = join(home, "testing.gguf");
  writeFileSync(path, "GGUF");
  model = null;
});
afterEach(() => {
  closeDb();
  rmSync(home, { recursive: true, force: true });
});

test("lifecycle actions share a private socket and reject unrelated files", async () => {
  const server = startRuntimeSocket(port, path, localApiKey(true));
  const socket = runtimeSocket(port, process.pid);
  try {
    expect(lstatSync(join(home, "ipc")).mode & 0o077).toBe(0);
    const client = runtimeClient(port, identity);
    expect((await client.status()).model).toBeNull();
    expect((await client.load(path)).model).toBe("testing");
    const status = await client.status();
    expect(status.maxTokens).toBeGreaterThan(0);
    expect(status.maxTokens).toBeLessThanOrEqual(status.contextSize);
    expect((await runtimeClient(port, identity).status()).path).toBe(path);
    await expect(client.load(join(home, "unknown.gguf"))).rejects.toThrow("not registered");
    expect((await client.unload()).model).toBeNull();
    chmodSync(join(home, "ipc"), 0o755);
    expect(() => runtimeClient(port, identity)).toThrow("private");
  } finally { await server.stop(true); }
  expect(existsSync(socket)).toBe(false);
});

test("a client disconnect during a reply leaves the runtime ready for new prompts", async () => {
  const server = startRuntimeSocket(port, path, localApiKey(true));
  try {
    const client = runtimeClient(port, identity);
    const options = { modelPath: path, messages: [{ role: "user" as const, content: "Hi" }], params: {} };
    const controller = new AbortController();
    await expect(client.chat({ ...options, signal: controller.signal }, () => controller.abort())).rejects.toThrow();
    let result = "";
    await client.chat(options, chunk => { result += chunk.text; });
    expect(result).toBe("test done");
    expect((await client.status()).pid).toBe(process.pid);
    await expect(client.chat({ ...options, messages: [] }, () => {})).rejects.toThrow("messages");
  } finally { await server.stop(true); }
});

test("an authenticated server never exposes status without a valid local key", async () => {
  const key = "test-runai-credential";
  const server = startRuntimeSocket(port, path, key);
  try {
    const url = `http://127.0.0.1:${port}/status`;
    const unix = runtimeSocket(port, process.pid);
    const rejected = await fetch(url, { unix });
    expect(rejected.status).toBe(401);
    expect(await rejected.text()).not.toContain(path);
    const allowed = await fetch(url, { unix, headers: { authorization: `Bearer ${key}` } });
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toMatchObject({ defaultPath: path });
  } finally { await server.stop(true); }
});

test("a local benchmark is ignored after changing hardware or replacing a file", () => {
  const hw = { computeBackend: "metal", gpuRenderer: "M4" } as CliHardwareInfo;
  saveBenchmark(path, hw, 234.5);
  closeDb();
  expect(measuredSpeeds(hw, [{ path }]).get(path)).toBe(234.5);
  expect(measuredSpeeds(hw, [{ path }], 12345).has(path)).toBe(false);
  expect(measuredSpeeds({ ...hw, gpuRenderer: "M5" }, [{ path }]).has(path)).toBe(false);
  writeFileSync(path, "different");
  expect(measuredSpeeds(hw, [{ path }]).has(path)).toBe(false);
});
