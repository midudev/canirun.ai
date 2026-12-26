import { describe, expect, test } from "bun:test";
import {
  getModelEvidence, INTELLIGENCE_INDEX_VERSION, modelQuality, models,
} from "@canirun/models";
import snapshot from "../packages/models/src/intelligence-index.json";
import { parseIndexPage, refreshIndex } from "../scripts/update-intelligence";
import {
  findModel, recommendModels, resolveHardware, serializeModel, serializeModelSummary,
} from "../src/lib/compatibility-api";

describe("Artificial Analysis Intelligence Index", () => {
  test("all mappings point to catalog models, retain their edition and round only once", () => {
    const ids = new Set(models.map(model => model.id));
    for (const [id, record] of Object.entries(snapshot.models)) {
      expect(ids.has(id)).toBe(true);
      expect(record.version).toMatch(/^v\d+\.\d+(\.\d+)?$/);
      expect(record.score).toBeGreaterThanOrEqual(0);
      expect(record.score).toBeLessThanOrEqual(100);
      expect(Math.round(record.score * 10) / 10).toBe(record.score);
      expect(getModelEvidence(findModel(id)!).intelligenceIndexUrl).toMatch(
        /^https:\/\/artificialanalysis\.ai\/(models\/releases|articles)\/[\w-]+$/,
      );
    }
  });

  test("reports the release month and the same evidence throughout the API", () => {
    const device = resolveHardware({ ramGb: 36, gpu: { name: "Apple M4 Max" } });
    if (!device.ok) throw new Error(device.error);
    expect(device.value.hw.memoryBandwidth).toBe(410);
    const picks = recommendModels(device.value.hw);
    const target = findModel("muse-glimmer-1.5-30b")!;
    const evidence = {
      releaseDate: "2026-12", intelligenceIndex: 31, intelligenceIndexVersion: INTELLIGENCE_INDEX_VERSION,
      intelligenceIndexUrl: "https://artificialanalysis.ai/models/releases/muse-glimmer-1-5",
    };
    expect(serializeModel(target)).toMatchObject(evidence);
    expect(serializeModelSummary(target)).toMatchObject(evidence);
    expect(serializeModel(findModel("mistral-5-nano-preview")!).publishedGguf).toMatchObject({
      name: "Q4_K_M", diskGB: 49.4, vramGB: 54.9,
    });
    expect(picks[0]).toMatchObject({ ...evidence, modelId: target.id, quantization: "Q4_K", diskSizeGb: 14.6 });
    expect(picks[1]).toMatchObject({ modelId: "inkling-2-mini", quantization: "IQ4_NL", diskSizeGb: 16.4 });
    expect(picks.some(item => item.modelId === "mistral-5-nano-preview")).toBe(false);
  });

  test("never copies another benchmark or the instruction-tuned score onto base weights", () => {
    for (const id of ["llama3.1-8b", "minimax-h3", "minimax-h3-image", "pplx-decider-v1.2", "gemma4-31b"]) {
      const result = serializeModel(findModel(id)!);
      expect(result.benchmark).toBeTruthy();
      expect(result).toMatchObject({ intelligenceIndex: null, intelligenceIndexVersion: null, intelligenceIndexUrl: null });
    }
    expect(getModelEvidence(findModel("gemma4-31b-it")!).intelligenceIndex).toBeGreaterThan(0);
  });

  test("uses release age and edition-aware scores without inflating historical results", () => {
    const common = { paramsBillions: 8, releaseDate: snapshot.retrievedAt.slice(0, 7) };
    const rank = (id: string) => modelQuality({ ...common, id });
    expect(rank("muse-glimmer-1.5-30b")).toBeGreaterThan(rank("inkling-2-mini"));
    expect(rank("qwen3.6-27b")).toBeGreaterThan(rank("phi-4-14b"));
    expect(rank("qwen3.6-27b")).toBeLessThan(rank("muse-glimmer-1.5-30b"));
    expect(rank("unknown")).toBeGreaterThan(modelQuality({ ...common, id: "unknown", releaseDate: "2020-01" }));
    expect(rank("unknown")).toBeGreaterThan(modelQuality({ ...common, id: "unknown", releaseDate: null }));
  });
});

describe("offline catalog refresh", () => {
  const prior = { test: { slug: "model", version: "v4.1", score: 29, article: "archive" } };
  function page(score: number | null) {
    const releases = [{ slug: "model", name: "Model", releaseDate: "2026-11-02", intelligenceIndex: score }];
    return parseIndexPage(JSON.stringify(JSON.stringify({
      name: "Artificial Analysis Intelligence Index v5.1.1", releases, capabilities: [],
    })));
  }

  test("updates only curated release mappings and preserves unscored historical results", () => {
    expect(refreshIndex(page(null), prior)).toEqual(prior);
    expect(refreshIndex(page(16.26), prior)).toEqual({ test: { slug: "model", version: "v5.1.1", score: 16.3 } });
    expect(refreshIndex(page(0), prior).test?.score).toBe(0);
    expect(prior.test.score).toBe(29);
  });

  test("fails closed on missing releases, disappearing scores and malformed pages", () => {
    expect(() => parseIndexPage("<html>error</html>")).toThrow("Cannot identify");
    expect(() => page(101)).toThrow("Unexpected");
    expect(() => refreshIndex(page(null), refreshIndex(page(8), prior))).toThrow("no longer lists");
    expect(() => refreshIndex(page(2), { test: { ...prior.test, slug: "absent" } })).toThrow("mapping");
  });
});
