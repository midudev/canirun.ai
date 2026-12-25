import { describe, expect, it } from "bun:test";
import { catalogHardware } from "../src/lib/hardware";
import { fitLabel, macBudget, modelEstimates, parseHubRepo } from "../src/lib/compare-memory";

describe("two Mac memory estimate", () => {
  const laptop = catalogHardware({ isAppleSilicon: true, ramGB: 16 });
  const studio = catalogHardware({ isAppleSilicon: true, ramGB: 64 });

  it("reserves each Mac's OS allowance without mutating individual fit", () => {
    expect(macBudget(laptop, studio)).toBe(60);
    expect(fitLabel(55, laptop)).toBe("Too large");
    expect(fitLabel(55, studio)).toBe("Too large");
    expect(laptop.totalUsableRAM).toBe(16);
  });

  it("rejects phones, unrelated devices and unknown memory", () => {
    expect(macBudget(laptop, { ...studio, isMobile: true })).toBeNull();
    expect(macBudget(laptop, { ...studio, isAppleSilicon: false })).toBeNull();
    expect(macBudget(laptop, { ...studio, totalUsableRAM: null })).toBeNull();
  });
});

describe("public Hugging Face model estimates", () => {
  it("recognizes repository IDs and model URLs", () => {
    expect(parseHubRepo("https://huggingface.co/Qwen/Qwen3-8B/")).toBe("Qwen/Qwen3-8B");
    expect(parseHubRepo(" org/model-1.0 ")).toBe("org/model-1.0");
    for (const id of ["../repo", "a/b/token", "https://example.org/a/b", "model", "a/b?private"]) {
      expect(() => parseHubRepo(id)).toThrow();
    }
  });

  it("uses the full parameter count or complete GGUF sizes, never isolated shards", () => {
    expect(modelEstimates({
      safetensors: { total: 8_190_735_360 },
      siblings: [
        { rfilename: "model.gguf", size: 4 * 1024 ** 3 },
        { rfilename: "model-00001-of-00002.gguf", size: 1024 },
        { rfilename: "mmproj.gguf", size: 1024 },
      ],
    })).toEqual([{ label: "Q4 estimate", gb: 4.7 }, { label: "model.gguf", gb: 4.5 }]);
    expect(modelEstimates({ gguf: { total: 0 } })).toEqual([]);
  });
});
