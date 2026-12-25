import { test, expect, vi } from "bun:test";
import * as p from "@clack/prompts";
import { handleHome } from "../src/commands/home";
import { autoStartApi } from "../src/commands/daemon";
import { isApiServerActive } from "../src/process-manager";

vi.mock("@clack/prompts", () => ({
  select: vi.fn(async () => Symbol("cancel")),
  isCancel: (value: unknown) => typeof value === "symbol",
  intro: vi.fn(),
  log: { warn: vi.fn() },
}));
vi.mock("../src/cli-utils", () => ({
  listInstalledModelOptions: async () => [{ path: "/models/bonsai-27b.gguf", name: "Bonsai" }],
}));
vi.mock("../src/update", () => ({
  checkForCliUpdate: async () => ({ state: "outdated", current: "1", latest: "2" }),
}));
vi.mock("../src/commands/daemon", () => ({ autoStartApi: vi.fn() }));
vi.mock("../src/process-manager", () => ({ isApiServerActive: vi.fn(), isPortInUse: async () => false }));

test.each([true, false])("API comes first even with a pending update (active=%s)", async (active) => {
  vi.mocked(isApiServerActive).mockResolvedValue(active);
  await handleHome();
  expect(autoStartApi).toHaveBeenCalledWith("/models/bonsai-27b.gguf");
  const { options } = vi.mocked(p.select).mock.lastCall![0];
  expect(options[0]).toMatchObject({
    value: "api",
    label: expect.stringContaining(active ? "http://127.0.0.1:" : "Start local API"),
  });
  expect(options.some(item => item.value === "chat")).toBe(true);
});
