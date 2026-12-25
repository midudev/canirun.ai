import { afterEach, describe, expect, test, vi } from "bun:test";
import { apiActionLabel, apiExample } from "../src/commands/model-actions";
import { autoStartApi, ensureDaemon } from "../src/commands/daemon";
import { getApiServerIdentity, isPortInUse } from "../src/process-manager";

vi.mock("../src/process-manager", () => ({
  getApiServerIdentity: vi.fn(),
  isPortInUse: vi.fn(),
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe("local API actions", () => {
  test("shows the live URL or the start action", () => {
    expect(apiActionLabel(true)).toContain("http://127.0.0.1:11435/v1");
    expect(apiActionLabel(false)).toContain("Start local API");
  });

  test("generates a pasteable request without exposing secrets or a local path", () => {
    vi.stubEnv("RUNAI_API_KEY", "example-not-a-real-key");
    const example = apiExample("/models/Alice's model.GGUF", true);
    expect(example).toContain("Authorization: Bearer $RUNAI_API_KEY");
    expect(example).not.toContain("example-not-a-real-key");
    expect(example).not.toContain("/models/");
    const body = example.split("-d '")[1]!.slice(0, -1);
    expect(body).not.toContain("'");
    expect(JSON.parse(body).model).toBe("Alice's model");
    expect(apiExample("bonsai-27b.gguf", false)).not.toContain("Authorization");
  });

  test("reuses the running server and its authentication setting", async () => {
    vi.mocked(getApiServerIdentity).mockResolvedValue({ pid: 55, requiresKey: true });
    expect(await ensureDaemon("second.gguf")).toEqual({ pid: 55, requiresKey: true, started: false });
    expect(isPortInUse).not.toHaveBeenCalled();
  });

  test("respects opt-out and never starts a server on an occupied port", async () => {
    vi.stubEnv("RUNAI_AUTO_SERVE", "0");
    expect(await autoStartApi("model.gguf")).toBe(false);
    expect(getApiServerIdentity).not.toHaveBeenCalled();
    vi.mocked(getApiServerIdentity).mockResolvedValue(null);
    vi.mocked(isPortInUse).mockResolvedValue(true);
    await expect(ensureDaemon("model.gguf", 12345)).rejects.toThrow("already in use");
    await expect(ensureDaemon("model.gguf", 65536)).rejects.toThrow("Invalid API port");
  });
});
