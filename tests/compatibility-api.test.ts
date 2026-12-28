import { describe, expect, it } from "bun:test";
import { evaluateCompatibility, findModel, resolveHardware } from "../src/lib/compatibility-api";
import { catalogHardware, getDeviceOverrides } from "../src/lib/hardware";
import { POST } from "../src/pages/api/compatibility";

const smallGpu = catalogHardware(getDeviceOverrides("gpu:Quadro P600")!);

describe("memory headroom", () => {
  it("uses the combined memory of identical discrete cards", () => {
    const hardware = resolveHardware({ gpu: { name: "RTX 4090", count: 2 } });
    if (!hardware.ok) throw new Error(hardware.error);
    const result = evaluateCompatibility(hardware.value.hw, findModel("qwen3.6-35b-a3b")!, "Q8_0");
    if (!result.ok) throw new Error(result.error);
    expect(hardware.value.detected).toMatchObject({ gpuCount: 2, vramGb: 24 });
    expect(result.value.compatible).toBe(true);
    expect(result.value.estimated.memoryHeadroomGb).toBe(10.6);
  });

  it("reserves system memory on Macs, integrated GPUs and phones", () => {
    for (const [gpu, budget] of [["Apple M1", 6], ["Radeon 780M", 6], ["iPhone", 4]] as const) {
      const hardware = resolveHardware({
        ramGb: 8, gpu: { name: gpu }, mobile: gpu === "iPhone", platform: gpu === "iPhone" ? "iOS" : null,
      });
      if (!hardware.ok) throw new Error(hardware.error);
      const result = evaluateCompatibility(hardware.value.hw, findModel("llama3.1-8b")!, "Q6_K");
      if (!result.ok) throw new Error(result.error);
      expect(result.value.compatible).toBe(false);
      expect(result.value.estimated.memoryHeadroomGb).toBeCloseTo(budget - 6.6);
    }
  });

  it("rejects unsupported configurations for multiple cards", () => {
    for (const gpu of [{ name: "Apple M1", count: 2 }, { name: "RTX 4090", count: 0 }, { count: 2 }]) {
      expect(resolveHardware({ ramGb: 32, gpu }).ok).toBe(false);
    }
  });
});

describe("quantization recommendations", () => {
  it("reports the minimum requirement without suggesting an impossible configuration", () => {
    const model = findModel("llama3.3-70b")!;
    const result = evaluateCompatibility(smallGpu, model);
    if (!result.ok) throw new Error(result.error);
    expect(result.value).toMatchObject({
      status: "insufficient", compatible: false, grade: "F",
      quantization: "Q2_K", recommendedQuantization: null,
      estimated: { tokensPerSecond: null, vramRequiredGb: Math.min(...model.quants.map(q => q.vramGB)) },
    });
    expect(result.value.notes.join(" ")).not.toMatch(/good balance|tokens\/second/);
  });

  it("can still suggest a viable lower precision for an explicit request", () => {
    const model = findModel("qwen3.6-35b-a3b")!;
    const result = evaluateCompatibility(smallGpu, model, "Q4_K_M");
    if (!result.ok) throw new Error(result.error);
    expect(result.value.estimated.tokensPerSecond).toBeNull();
    expect(result.value.recommendedQuantization).toBe("Q2_K");
    const fallback = evaluateCompatibility(smallGpu, model, result.value.recommendedQuantization);
    expect(fallback.ok && fallback.value.compatible).toBe(true);
  });

  it("does not infer speed or fit when only bandwidth is known", () => {
    const result = evaluateCompatibility(catalogHardware({ memoryBandwidth: 500 }), findModel("qwen3-8b")!);
    if (!result.ok) throw new Error(result.error);
    expect(result.value.status).toBe("unknown");
    expect(result.value.estimated.tokensPerSecond).toBeNull();
    expect(result.value.recommendedQuantization).toBeNull();
  });
});

describe("context-aware API", () => {
  it("uses the requested context on the HTTP route and rejects malformed settings", async () => {
    const requestFor = (settings: Record<string, unknown>) => {
      const request = new Request("https://canirun.ai/api/compatibility", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hardware: { gpu: { name: "RTX 4090", vramGb: 24 }, ramGb: 16 },
          modelId: "llama3.1-8b",
          ...settings,
        }),
      });
      return POST({ request } as Parameters<typeof POST>[0]);
    };
    const response = await requestFor({ contextTokens: 131072, quantization: "F16" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      compatible: false, recommendedQuantization: "Q4_K_M",
      estimated: { contextTokens: 131072, extraCacheGb: 15.5, tokensPerSecond: null },
    });
    for (const settings of [{ contextTokens: "4096" }, { contextTokens: null }, { quantization: 8 }, { hardware: { gpu: { name: 123 } } }]) {
      expect((await requestFor(settings)).status).toBe(400);
    }
  });

  it("uses the same cache allowance for fit, headroom and the suggested quantization", () => {
    const gpu = catalogHardware(getDeviceOverrides("gpu:RTX 4090")!);
    const model = findModel("llama3.1-8b")!;
    const baseline = evaluateCompatibility(gpu, model, "F16");
    const result = evaluateCompatibility(gpu, model, "F16", 131072);
    if (!result.ok || !baseline.ok) throw new Error("Missing evaluation");
    expect(baseline.value.compatible).toBe(true);
    expect(result.value.compatible).toBe(false);
    expect(result.value.estimated).toMatchObject({
      extraCacheGb: 15.5, contextTokens: 131072, genericCacheEstimate: false, tokensPerSecond: null,
    });
    expect(result.value.estimated.vramRequiredGb).toBeCloseTo(baseline.value.estimated.vramRequiredGb + 15.5);
    expect(result.value.estimated.memoryHeadroomGb).toBeCloseTo(baseline.value.estimated.memoryHeadroomGb! - 15.5);
    expect(result.value.recommendedQuantization).not.toBe("F16");
    const alternate = evaluateCompatibility(gpu, model, result.value.recommendedQuantization, 131072);
    expect(alternate.ok && alternate.value.compatible).toBe(true);
  });

  it("rejects fractional, unsupported and out-of-range contexts", () => {
    const model = findModel("qwen3-8b")!;
    for (const n of [42, 4096.5, model.contextLength + 1, NaN]) {
      expect(evaluateCompatibility(smallGpu, model, null, n)).toEqual({ ok: false, error: "invalid_context_length" });
    }
    for (const id of ["flux2-dev", "laya", "clef-omni"]) {
      expect(evaluateCompatibility(smallGpu, findModel(id)!, null, 4096))
        .toEqual({ ok: false, error: "invalid_context_length" });
      const result = evaluateCompatibility(smallGpu, findModel(id)!);
      if (!result.ok) throw new Error(result.error);
      expect(result.value.estimated.tokensPerSecond).toBeNull();
      expect(result.value.notes.join(" ")).not.toMatch(/KV cache|tokens\/second/);
    }
  });
});

describe("findModel", () => {
  // gemma4-31b (base) normalizes to the same token as the gemma4:31b tag,
  // which belongs to the instruct model.
  it("resolves a literal Ollama tag before a normalized id", () => {
    expect(findModel("gemma4:31b")?.id).toBe("gemma4-31b-it");
    expect(findModel("gemma4-31b")?.id).toBe("gemma4-31b");
  });
});
