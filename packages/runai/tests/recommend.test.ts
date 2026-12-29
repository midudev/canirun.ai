import { describe, expect, test } from "bun:test";
import { getModelEvidence, getRunaiSource, models } from "@canirun/models";
import { resolveCatalogDownload } from "../src/install";
import { runtimeRestriction } from "../src/model-support";
import { indexLabel } from "../src/output";
import { cliFixture } from "./cli-fixture";
import {
  compareEvidence,
  findCatalogMatches,
  findModelByName,
  inferenceParamsBillions,
  quantChoices,
  recommendTopModels,
  searchCatalog,
  unavailableModel,
} from "../src/recommend";
import type { CliHardwareInfo } from "../src/types";

const hw: CliHardwareInfo = {
  gpuRenderer: "Apple M4",
  gpuVendor: "Apple",
  gpuCores: 10,
  ramGB: 24,
  estimatedVRAM: null,
  memoryBandwidth: 273,
  systemRAM: null,
  deviceMemoryRaw: null,
  webgpu: false,
  webgpuDevice: null,
  webgpuArch: "m4",
  isAppleSilicon: true,
  totalUsableRAM: 24,
  platform: "macOS",
  cpuBenchmark: 110,
  isMobile: false,
  deviceName: "Apple M4",
};

describe("recommendTopModels", () => {
  test("sorts versions numerically before scores, with unscored models last", () => {
    const empty = getModelEvidence();
    const older = { ...empty, intelligenceIndex: 50, intelligenceIndexVersion: "v4.9", releaseDate: "2026-03" };
    const newer = { ...older, intelligenceIndex: 0, intelligenceIndexVersion: "v4.10", releaseDate: "2026-11" };
    const higher = { ...newer, intelligenceIndex: 12, releaseDate: "2026-10" };
    const results = [empty, older, newer, higher];
    expect(results.toSorted((a, b) => compareEvidence(a, b, "intelligence"))).toEqual([higher, newer, older, empty]);
    expect(results.toSorted((a, b) => compareEvidence(a, b, "newest"))).toEqual([newer, higher, older, empty]);
    expect(indexLabel(empty, true)).toBe("—");
    expect(indexLabel(newer, true)).toBe("0*");
    expect(indexLabel(older)).toContain("v4.9 (historical)");
  });

  test("checks the Apple silicon build's ranking without GPU initialization or downloads", () => {
    using cli = cliFixture();
    const profile = { ...hw, ramGB: 36, totalUsableRAM: 36, gpuRenderer: "Apple M4 Max", memoryBandwidth: 410 };
    const program = `import { recommendTopModels } from "./recommend.ts";
      console.log(JSON.stringify(recommendTopModels(${JSON.stringify(profile)}, 2)));`;
    const result = Bun.spawnSync([process.execPath, "-e", program], {
      cwd: import.meta.dir + "/../src", env: cli.env,
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout.toString())).toMatchObject([
      { id: "muse-glimmer-1.5-30b", quant: "Q4_K", memoryNeededGB: 16.6, releaseDate: "2026-12", intelligenceIndex: 31 },
      { id: "inkling-2-mini", quant: "IQ4_NL", memoryNeededGB: 18.6, releaseDate: "2026-11", intelligenceIndex: 19 },
    ]);
  });

  test("explains unsupported models but never offers them as downloads", async () => {
    for (const id of ["muse-glimmer-1.5-30b", "inkling-2-mini", "qwen4-35b-a3b"]) {
      expect(runtimeRestriction(id)).toBeNull();
    }
    expect(runtimeRestriction("mistral-5-nano-preview")).toContain("NemoChonk");
    expect(unavailableModel("qwen", hw)).toBeUndefined();
    expect(unavailableModel("Mistral 5 Nano", hw)).toMatchObject({
      status: "cannot-run", quant: "Q4_K_M", diskNeededGB: 49.4, memoryNeededGB: 54.9,
    });
    const target = findModelByName("mistral-5-nano-preview", hw)!;
    expect(searchCatalog(target.id, hw)).toHaveLength(0);
    await expect(resolveCatalogDownload(target)).rejects.toThrow("NemoChonk");
  });

  test("resolves Qwen 3.6 by ID and Ollama alias to the pinned GGUF, even on high-memory hardware", async () => {
    for (const name of ["qwen3.6-35b-a3b", "qwen3.6:35b-a3b"]) {
      const match = findModelByName(name, { ...hw, ramGB: 128, totalUsableRAM: 128 });
      expect(match).toMatchObject({ id: "qwen3.6-35b-a3b", quant: "Q4_K_M", diskNeededGB: 20.2 });
      const digest = "d372de8e934898a59e6ccfabc3368474711384d8f1fd4d22d87a3f0a45400cdc";
      expect(await resolveCatalogDownload(match!)).toMatchObject({
        url: `https://registry.ollama.ai/v2/library/qwen3.6/blobs/sha256:${digest}`,
        sizeBytes: 21718480960,
        sha256: digest,
      });
    }
  });

  // gemma4-31b (base) compacts to the same token as the gemma4:31b tag,
  // which belongs to the instruct model.
  test("resolves a literal Ollama tag before a compacted id", () => {
    const big = { ...hw, ramGB: 128, totalUsableRAM: 128 };
    expect(findModelByName("gemma4:31b", big)?.id).toBe("gemma4-31b-it");
    expect(findModelByName("gemma4-31b", big)?.id).toBe("gemma4-31b");
  });

  test("scores Meta's downloadable Glimmer weights independently of estimated web quants", () => {
    expect(findModelByName("muse-glimmer-1.5:30b", hw)).toMatchObject({
      id: "muse-glimmer-1.5-30b", quant: "Q4_K", diskNeededGB: 14.6,
    });
    expect(findModelByName("muse-glimmer-30b", hw)).toMatchObject({
      quant: "Q4_K_M", diskNeededGB: 15.6,
    });
  });

  test("only advertises known chat downloads, even for named searches", () => {
    const large = { ...hw, ramGB: 4096, totalUsableRAM: 4096 };
    const available = new Set(models.filter(getRunaiSource).map(m => m.id));
    for (const match of recommendTopModels(large, models.length)) {
      expect(available.has(match.id), match.id).toBe(true);
    }
    expect(searchCatalog("qwen3.5-397b-a17b", large)).toEqual([]);
    expect(searchCatalog("pplx-decider-flash-v1.2", large)).toEqual([]);
    expect(searchCatalog("qwen3.6-35b-a3b", large)[0]?.id).toBe("qwen3.6-35b-a3b");
    // Keep explicit lookup working for manually installed and newly published weights.
    expect(findModelByName("qwen3.5-397b-a17b", large)?.id).toBe("qwen3.5-397b-a17b");
  });

  test("every advertised registry download is a pinned official model layer", () => {
    for (const model of models) {
      const source = getRunaiSource(model);
      if (source?.kind !== "ollama") continue;
      expect(model.ollamaId).toBe(source.tag);
      expect(source.url).toMatch(/^https:\/\/registry\.ollama\.ai\/v2\/library\/[a-z\d.-]+\/blobs\/sha256:[a-f\d]{64}$/);
      expect(source.bytes).toBeGreaterThan(0);
    }
    const example = models.find(m => m.id === "qwen3.5-4b")!;
    expect(getRunaiSource({ ...example, ollamaId: "other/qwen3.5:4b", ggufRepo: "third-party/Model" })).toBeNull();
  });

  test("returns top 3 viable models", () => {
    const list = recommendTopModels(hw, 3);
    expect(list.length).toBe(3);
    expect(list[0]?.status).not.toBe("cannot-run");
    expect(list[0]?.memoryNeededGB).toBeGreaterThan(0);
  });

  test("ranks comfortable fits ahead of tight ones by default", () => {
    const list = recommendTopModels({ ...hw, totalUsableRAM: 36, ramGB: 36 }, Infinity);
    const tight = list.findIndex(m => m.status === "tight");
    expect(tight).toBeGreaterThan(0);
    expect(list.slice(tight).some(m => m.status === "can-run")).toBe(false);
  });

  test("resolves canonical and Ollama-style model names", () => {
    expect(findModelByName("qwen3-8b", hw)?.id).toBe("qwen3-8b");
    expect(findModelByName("qwen3:8b", hw)?.id).toBe("qwen3-8b");
    expect(findModelByName("qwen3-8b", hw)?.ggufRepo).toBe("Qwen/Qwen3-8B-GGUF");
  });

  test("uses active experts for MoE inference cost", () => {
    const moe = models.find((model) => model.id === "qwen3-30b-a3b");
    const moeWithoutStructuredMetadata = models.find((model) => model.id === "agents-a1");
    const dense = models.find((model) => model.id === "qwen3-8b");
    expect(moe && inferenceParamsBillions(moe)).toBe(3.3);
    expect(moeWithoutStructuredMetadata && inferenceParamsBillions(moeWithoutStructuredMetadata)).toBe(3);
    expect(dense && inferenceParamsBillions(dense)).toBe(8);

    // The publisher's smallest complete file needs 19.6 GB. A 24 GB
    // unified-memory machine reserves 6 GB for the OS.
    expect(findModelByName("qwen3-30b-a3b", hw)).toMatchObject({
      quant: "Q4_K_M", status: "cannot-run", expectedTokensPerSec: null,
    });
    const recommendation = findModelByName("qwen3-30b-a3b", { ...hw, totalUsableRAM: 36, ramGB: 36 });
    expect(recommendation?.activeParamsBillions).toBe(3.3);
    expect(recommendation?.memoryNeededGB).toBeGreaterThan(10);
    expect(recommendation?.expectedTokensPerSec).toBeGreaterThan(50);
  });

  test("ranks only publisher GGUFs, including explicit small quantizations", () => {
    expect(quantChoices("qwen3-8b", hw).map(m => m.quant)).toEqual(["Q8_0", "Q6_K", "Q5_K_M", "Q4_K_M"]);
    expect(quantChoices("qwen3-0.6b", hw)).toMatchObject([{ quant: "Q8_0", diskNeededGB: 0.6 }]);
    expect(searchCatalog("qwen3-8b", hw, 1, { quant: "F16" })).toEqual([]);
    expect(searchCatalog("qwen3-8b", hw, 1, { maxSize: 5 })).toMatchObject([{ quant: "Q4_K_M", diskNeededGB: 4.7 }]);
    expect(quantChoices("nemotron-3.5-bolt-74b-a9b", hw)).toMatchObject([{ quant: "IQ2_XXS" }]);
  });

  test("skips superseded lineage members in recommendations", () => {
    const ids = new Set(recommendTopModels(hw, 80).map((model) => model.id));
    expect(ids.has("qwen3-0.6b")).toBe(false);
    expect(ids.has("qwen3.5-0.8b")).toBe(true);
    expect(ids.has("qwen3-1.7b")).toBe(false);
    expect(ids.has("qwen3.5-2b")).toBe(true);
    expect(ids.has("qwen3-8b")).toBe(true);
  });

  test("empty catalog search skips superseded models", () => {
    const ids = new Set(searchCatalog("", hw, 80).map((model) => model.id));
    expect(ids.has("qwen3-0.6b")).toBe(false);
    expect(ids.has("qwen3.5-0.8b")).toBe(true);
  });

  test("findModelByName still resolves superseded models", () => {
    expect(findModelByName("qwen3-0.6b", hw)?.id).toBe("qwen3-0.6b");
    expect(findModelByName("qwen3-30b-a3b", hw)?.id).toBe("qwen3-30b-a3b");
  });

  test("named catalog search still finds superseded models", () => {
    const ids = searchCatalog("qwen3-0.6b", hw, 25).map((model) => model.id);
    expect(ids).toContain("qwen3-0.6b");
  });

  test("resolves human names, compact ids, and Hugging Face repos", () => {
    expect(findModelByName("Qwen 3.5 4B", hw)?.id).toBe("qwen3.5-4b");
    expect(findModelByName("qwen3.5 4b", hw)?.id).toBe("qwen3.5-4b");
    expect(findModelByName("qwen3.5:4b", hw)?.id).toBe("qwen3.5-4b");
    expect(findModelByName("Qwen/Qwen3-8B", hw)?.id).toBe("qwen3-8b");
    expect(findModelByName("qwen3.5-4", hw)?.id).toBe("qwen3.5-4b");
  });

  test("does not auto-pick a family name when several models match", () => {
    expect(findModelByName("qwen", hw)).toBeNull();
    expect(findModelByName("qwen3.5", hw)).toBeNull();
    const matches = findCatalogMatches("qwen3.5", hw, 12).map((item) => item.model.id);
    expect(matches).toContain("qwen3.5-4b");
    expect(matches).toContain("qwen3.5-9b");
    expect(matches.some((id) => id.startsWith("qwen3-"))).toBe(false);
  });
});
