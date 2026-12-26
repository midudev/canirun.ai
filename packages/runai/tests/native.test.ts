import { expect, test, vi } from "bun:test";
import native from "../native.json";

const calls = vi.hoisted(() => ({
  dispose: vi.fn(),
  loadModel: vi.fn(),
  getLlama: vi.fn(),
}));

vi.mock("node-llama-cpp", () => ({
  LlamaLogLevel: { error: "error" },
  getLlama: calls.getLlama,
}));

test("the loader rejects unreviewed engines and cannot fall back to upstream binaries or downloads", async () => {
  const { ensureLlama } = await import("../src/llamacpp");
  for (const llamaCppRelease of [
    { repo: native.repository, release: "v1.0.0" },
    { repo: "other/llama.cpp", release: native.release },
    undefined,
  ]) {
    calls.getLlama.mockResolvedValueOnce({ llamaCppRelease, dispose: calls.dispose, loadModel: calls.loadModel });
    await expect(ensureLlama()).rejects.toThrow("Reinstall runai");
  }
  expect(calls.dispose).toHaveBeenCalledTimes(3);
  expect(calls.loadModel).not.toHaveBeenCalled();
  expect(calls.getLlama).toHaveBeenCalledWith({
    logLevel: "error", build: "never", skipDownload: true, usePrebuiltBinaries: false,
  });
  const verified = { llamaCppRelease: { repo: native.repository, release: native.release } };
  calls.getLlama.mockResolvedValueOnce(verified);
  expect(await ensureLlama()).toBe(verified);
});
