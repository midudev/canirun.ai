import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import { pullModel } from "../src/pull";

let dir: string;
vi.mock("../src/config", () => ({ get RUNAI_MODEL_DIR() { return dir; } }));
vi.mock("@clack/prompts", () => ({ log: { info: vi.fn(), success: vi.fn() } }));
const digest = createHash("sha256").update("abcdef").digest("hex");
const url = "https://example.org/test.gguf";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "runai-integrity-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true });
});

test("resumes a download and checks the prefix along with incoming bytes", async () => {
  writeFileSync(join(dir, "test.gguf.part"), "abc");
  const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response("def", { status: 206, headers: { "content-range": "bytes 3-5/6" } }),
  );
  const target = await pullModel(url, undefined, "test", digest);
  expect(readFileSync(target, "utf8")).toBe("abcdef");
  expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({ Range: "bytes=3-" });
  expect(await pullModel(url, undefined, "test", digest)).toBe(target);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("rejects a same-size mismatch without publishing the partial file", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("abcdeg"));
  await expect(pullModel(url, undefined, "test", digest)).rejects.toThrow("SHA-256 mismatch");
  expect(existsSync(join(dir, "test.gguf"))).toBe(false);
  expect(existsSync(join(dir, "test.gguf.part"))).toBe(false);
});

test("uses Hub LFS metadata and restarts if the server ignores Range", async () => {
  writeFileSync(join(dir, "test.gguf.part"), "xyz");
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { "x-linked-etag": `"${digest}"` } }))
    .mockResolvedValueOnce(new Response("abcdef"));
  const file = await pullModel("https://huggingface.co/org/repo/resolve/main/test.gguf");
  expect(readFileSync(file, "utf8")).toBe("abcdef");
});

test("requires a trusted checksum for other hosts", async () => {
  const fetchMock = vi.spyOn(globalThis, "fetch");
  await expect(pullModel(url)).rejects.toThrow("--sha256");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("catalog downloads verify the pinned Ollama digest before making a model available", async () => {
  const { installCatalogModel } = await import("../src/install");
  const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("GGUF-invalid"));
  await expect(installCatalogModel({
    id: "qwen3.6-35b-a3b", name: "Qwen 3.6 35B-A3B", sourceUrl: "https://huggingface.co/Qwen/Qwen3.6-35B-A3B",
    ollamaId: "qwen3.6:35b-a3b", quant: "Q4_K_M",
  })).rejects.toThrow("SHA-256 mismatch");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(existsSync(join(dir, "qwen3.6-35b-a3b.gguf"))).toBe(false);
  expect(existsSync(join(dir, "qwen3.6-35b-a3b.gguf.part"))).toBe(false);
});
