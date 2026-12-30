import { describe, expect, it } from "bun:test";
import { models, getActiveParamsBillions, getEvaluationOptions, getLicenseTier, getLineageSuccessor, getRunaiSource, isCommercialLicense, isCurrentInLineage, LICENSE_POLICIES, requiresLlama12 } from "../src/data/models";
import { ALL_LICENSES, getLicenseByName } from "../src/data/licenses";
import { getCompanyByProvider } from "../src/data/companies";
import { matchesUseCategory, normalizeUseFilter } from "../src/lib/use-categories";
import { modelSearchIndex, normalizeModelSearch } from "../src/lib/model-search";
import { evaluateModelComplete, type HardwareInfo } from "../src/lib/hardware";

it("reads decimal active parameter counts and defaults to total size for malformed metadata", () => {
  const moe = { architecture: "moe", paramsBillions: 35 } as const;
  expect(getActiveParamsBillions({ ...moe, activeParams: "about 3.25 B active" })).toBe(3.25);
  expect(getActiveParamsBillions({ ...moe, activeParams: "3.2.5B" })).toBe(35);
});

function makeHW(overrides: Partial<HardwareInfo> = {}): HardwareInfo {
  return {
    gpuRenderer: null,
    gpuVendor: null,
    gpuCores: null,
    ramGB: null,
    estimatedVRAM: null,
    memoryBandwidth: null,
    systemRAM: null,
    webgpu: false,
    webgpuDevice: null,
    webgpuArch: null,
    isAppleSilicon: false,
    totalUsableRAM: null,
    platform: null,
    cpuBenchmark: null,
    isMobile: false,
    deviceName: null,
    ...overrides,
  };
}

const RTX_4090 = makeHW({ deviceName: "NVIDIA RTX 4090", estimatedVRAM: 24, memoryBandwidth: 1008 });

describe("Nemotron 3.5 Bolt 74B-A9B", () => {
  const model = models.find((m) => m.id === "nemotron-3.5-bolt-74b-a9b")!;

  it("is in the catalog as a 74B MoE with 9B active", () => {
    expect(model).toBeDefined();
    expect(model.architecture).toBe("moe");
    expect(getEvaluationOptions(model).activeParamsBillions).toBe(9);
  });

  // NVIDIA packs the 2-bit checkpoint to stay "below 24 GB".
  // https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-74B-A9B-24GB
  it("runs at its lowest quant on the 24 GB card it is packed for", () => {
    const lowest = model.quants[0]!;
    const { status } = evaluateModelComplete(
      lowest.vramGB,
      RTX_4090,
      model.paramsBillions,
      getEvaluationOptions(model),
    );
    expect(status).not.toBe("cannot-run");
  });

  it("uses the permissive OpenMDW 1.1 license", () => {
    expect(getLicenseByName(model.license!)).toBeDefined();
    expect(getLicenseTier(model.license)).toBe("open");
    expect(isCommercialLicense(model.license)).toBe(true);
  });
});

function byId(id: string) {
  const model = models.find((m) => m.id === id);
  if (!model) throw new Error(`missing model ${id}`);
  return model;
}

describe("Catalog search", () => {
  it("finds the same model by display name, id, common spellings and publisher", () => {
    const model = byId("qwen3.6-35b-a3b");
    const index = modelSearchIndex(model.id, model.name, model.provider);
    for (const query of [model.name, model.id, "qwen3.6", "QWEN 3.6 35B", "35b_a3b", "alibaba"]) {
      expect(index).toContain(normalizeModelSearch(query));
    }
    expect(index).not.toContain(normalizeModelSearch("qwen 36"));
  });
});

describe("Muse Glimmer 1.5 30B", () => {
  it("uses Meta's full context window and official weights", () => {
    const model = byId("muse-glimmer-1.5-30b");
    expect(model).toMatchObject({
      provider: "Meta",
      family: "Muse",
      architecture: "dense",
      paramsBillions: 29.6,
      contextLength: 1048576,
      license: "Apache 2.0",
      url: "https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B",
      ggufRepo: "meta-models/Muse-Glimmer-1.5-30B-GGUF",
      ollamaId: "muse-glimmer-1.5:30b",
      tools: true,
      thinking: true,
    });
    expect(model.useCase).toContain("vision");
    expect(getLineageSuccessor(byId("muse-glimmer-30b"), models)).toBe(model);
    expect(isCurrentInLineage(byId("muse-spark-open"), models)).toBe(true);
  });
});

describe("Qwen4 35B-A3B", () => {
  const model = byId("qwen4-35b-a3b");

  // 35B core + 20B per-layer n-gram embeddings + 2B MTP, 56.8B in the checkpoint.
  // https://huggingface.co/Qwen/Qwen4-35B-A3B
  it("is a 56.8B multimodal MoE with 3B active on decode", () => {
    expect(model.architecture).toBe("moe");
    expect(model.paramsBillions).toBe(56.8);
    expect(getEvaluationOptions(model).activeParamsBillions).toBe(3);
    expect(model.useCase).toContain("vision");
    expect(model.contextLength).toBe(1048576);
  });

  it("uses official distribution channels", () => {
    expect(model.url).toBe("https://huggingface.co/Qwen/Qwen4-35B-A3B");
    expect(model.ollamaId).toBe("qwen4:35b-a3b");
    // Qwen publishes no official GGUF repository.
    expect(model.ggufRepo).toBeUndefined();
  });

  // ~36 GB at Q4 vs ~23 GB for Qwen 3.6 35B-A3B: it must not hide its
  // predecessor from machines where only the smaller one fits.
  it("does not supersede Qwen 3.6 35B-A3B", () => {
    expect(getLineageSuccessor(byId("qwen3.6-35b-a3b"), models)).toBeNull();
    expect(isCurrentInLineage(byId("qwen3.6-35b-a3b"), models)).toBe(true);
  });
});

describe("DeepSeek V4.1 Flash", () => {
  const model = byId("deepseek-v4.1-flash-1214");

  // 552B backbone + 196B Engram memory, 763.2B in the checkpoint.
  // https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214
  it("is a 763B multimodal MoE with 16B active on decode", () => {
    expect(model.architecture).toBe("moe");
    expect(model.paramsBillions).toBe(763);
    expect(getEvaluationOptions(model).activeParamsBillions).toBe(16);
    expect(model.useCase).toContain("vision");
    expect(model.contextLength).toBe(1048576);
  });

  it("keeps the smaller V4 Flash accessible as a previous version", () => {
    const october = byId("deepseek-v4.1-flash");
    expect(october.url).toMatch(/-1017$/);
    expect(model.url).toMatch(/-1214$/);
    expect(getLineageSuccessor(october, models)).toBe(model);
    const v4 = byId("deepseek-v4-flash");
    expect(v4.paramsBillions).toBe(284);
    expect(isCurrentInLineage(v4, models)).toBe(false);
    expect(getLineageSuccessor(v4, models)).toBe(model);
    expect(isCurrentInLineage(model, models)).toBe(true);
  });
});

describe("December 2026 releases", () => {
  it.each([
    ["mistral-5-nano-preview", 95.2, 6.7],
    ["mistral-5-flash-preview", 422.1, 24.1],
    ["glm-5.4", 754, 32],
    ["hy4.1-flash", 220, 12],
    ["nemotron-cascade-3-30b-a3b", 31.6, 3],
    ["ling-3.3-flash", 564.5, 25],
    ["intellect-4", 284, 13],
    ["ergo", 1106, 55],
    ["clef-2", 56.8, 3],
  ] as const)("uses total and active parameters separately for %s", (id, total, active) => {
    const model = byId(id);
    expect(model.paramsBillions).toBe(total);
    expect(getEvaluationOptions(model).activeParamsBillions).toBe(active);
    expect(model.contextLength).toBe(1048576);
    expect(model.releaseDate).toBe("2026-12");
    expect(model.quants.find((q) => q.bits === 4)!.vramGB).toBeGreaterThan(total * 0.5);
  });

  it("keeps the text-only Dory 2.0 in the lightweight category", () => {
    const dory = byId("nemotron-dory-2.0-4b");
    expect(dory.contextLength).toBe(262144);
    expect(dory.useCase).not.toContain("vision");
    expect(matchesUseCategory(dory.useCase, dory.paramsBillions, "small")).toBe(true);
  });
});

describe("Inkling 2 Mini", () => {
  const model = byId("inkling-2-mini");

  // 3.4B weights are routed per token, but the middle 12 of 24 layers run three
  // times, so a token reads 5.4B. Speed has to be estimated from the latter.
  // https://huggingface.co/thinkingmachines/Inkling-2-Mini#parameters
  it("is a 26.4B looped MoE scored on its 5.4B effective active parameters", () => {
    expect(model.architecture).toBe("moe");
    expect(model.paramsBillions).toBe(26.4);
    expect(getEvaluationOptions(model).activeParamsBillions).toBe(5.4);
    expect(model.useCase).toContain("vision");
    expect(model.contextLength).toBe(1048576);
  });

  // Thinking Machines supports "Apple silicon devices with 32GB or more memory".
  it("runs on the 32 GB Mac it is supported on", () => {
    const mac = makeHW({ isAppleSilicon: true, totalUsableRAM: 32, memoryBandwidth: 273 });
    const lowest = model.quants[0]!;
    const { status } = evaluateModelComplete(
      lowest.vramGB,
      mac,
      model.paramsBillions,
      getEvaluationOptions(model),
    );
    expect(status).toBe("can-run");
  });

  it("belongs to Thinking Machines", () => {
    expect(getCompanyByProvider(model.provider)?.slug).toBe("thinking-machines");
  });
});

describe("Nemotron 3 Super, Cascade 2 and Nano Omni", () => {
  // Sizes from each publisher model.url: safetensors total, n_routed_experts
  // and num_experts_per_tok in config.json (llm_config for Nano Omni).
  it.each([
    ["nemotron-3-super-120b-a12b", 123.6, 12, 512, 22],
    ["nemotron-cascade-2-30b-a3b", 31.6, 3, 128, 6],
    ["nemotron-3-nano-omni-30b-a3b", 33, 3, 128, 6],
  ])("%s is a %fB MoE with %iB active", (id, total, active, experts, perToken) => {
    const model = byId(id);
    expect(model.architecture).toBe("moe");
    expect(model.paramsBillions).toBe(total);
    expect(getEvaluationOptions(model).activeParamsBillions).toBe(active);
    expect(model.moe?.numExperts).toBe(experts);
    expect(model.moe?.activeExperts).toBe(perToken);
  });

  // NVIDIA publishes no official GGUF for these models; Ollama tags from
  // ollama.com/library/{nemotron-3-super,nemotron-cascade-2,nemotron3}/tags.
  it.each([
    ["nemotron-3-super-120b-a12b", "https://huggingface.co/nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-BF16", "nemotron-3-super:120b-a12b"],
    ["nemotron-cascade-2-30b-a3b", "https://huggingface.co/nvidia/Nemotron-Cascade-2-30B-A3B", "nemotron-cascade-2:30b-a3b"],
    ["nemotron-3-nano-omni-30b-a3b", "https://huggingface.co/nvidia/Nemotron-3-Nano-Omni-30B-A3B-Reasoning-BF16", "nemotron3:33b"],
  ])("%s uses official distribution channels", (id, url, ollamaId) => {
    const model = byId(id);
    expect(model.url).toBe(url);
    expect(model.ollamaId).toBe(ollamaId);
    expect(model.ggufRepo).toBeUndefined();
  });

  it("understands images as input", () => {
    expect(byId("nemotron-3-nano-omni-30b-a3b").useCase).toContain("vision");
  });
});

// Tags from the official Ollama library: ollama.com/library/gemma4/tags and
// ollama.com/library/ornith-1.5/tags.
describe("Gemma 4 and Ornith 1.5 Ollama tags", () => {
  it.each([
    ["gemma4-e2b-it", "gemma4:e2b"],
    ["gemma4-e4b-it", "gemma4:e4b"],
    ["gemma4-12b-it", "gemma4:12b"],
    ["gemma4-26b-a4b-it", "gemma4:26b-a4b"],
    ["gemma4-31b-it", "gemma4:31b"],
    ["ornith-1.5-9b", "ornith-1.5:9b"],
    ["ornith-1.5-35b-a3b", "ornith-1.5:35b"],
    ["ornith-1.5-122b", "ornith-1.5:122b"],
    ["ornith-1.5-397b", "ornith-1.5:397b"],
  ])("%s -> %s", (id, ollamaId) => {
    expect(byId(id).ollamaId).toBe(ollamaId);
  });

  // Ollama only ships the instruct weights; the base model has no tag.
  it("leaves the Gemma 4 31B base model without an Ollama tag", () => {
    expect(byId("gemma4-31b").ollamaId).toBeUndefined();
  });
});

describe("Ornith 1.5 397B", () => {
  const model = byId("ornith-1.5-397b");

  // 403.4B in the checkpoint, Qwen 3.5 397B-A17B architecture with 512
  // experts and 10 routed per token.
  // https://huggingface.co/ornith-ai/Ornith-1.5-397B
  it("is a 403.4B MoE with 17B active", () => {
    expect(model.architecture).toBe("moe");
    expect(model.paramsBillions).toBe(403.4);
    expect(getEvaluationOptions(model).activeParamsBillions).toBe(17);
    expect(model.contextLength).toBe(262144);
  });

  it("uses official distribution channels", () => {
    expect(model.url).toBe("https://huggingface.co/ornith-ai/Ornith-1.5-397B");
    expect(model.ggufRepo).toBe("ornith-ai/Ornith-1.5-397B-GGUF");
    expect(model.license).toBe("MIT");
  });
});

describe("new releases supersede their predecessors", () => {
  it.each([
    ["ornith-1.0-9b", "ornith-1.5-9b"],
    ["ornith-1.0-35b", "ornith-1.5-35b-a3b"],
    ["lfm2-24b", "lfm2.5-24b-a2b"],
    ["nemotron-nano-30b", "nemotron-3.5-lightning-30b-a3b"],
    ["nemotron-cascade-2-30b-a3b", "nemotron-cascade-3-30b-a3b"],
    ["minimax-m3", "minimax-m3.1-flash"],
    ["ideogram-4", "ideogram-4.6-dev"],
  ])("%s -> %s", (older, newer) => {
    expect(getLineageSuccessor(byId(older), models)?.id).toBe(newer);
    expect(isCurrentInLineage(byId(newer), models)).toBe(true);
  });
});

describe("new licenses and companies", () => {
  it("every license in the catalog has a license page", () => {
    const missing = [...new Set(models.map((m) => m.license).filter(Boolean))]
      .filter((license) => !getLicenseByName(license!));
    expect(missing).toEqual([]);
  });

  it("license pages and catalog helpers share one policy", () => {
    for (const license of ALL_LICENSES) {
      expect(LICENSE_POLICIES[license.name]).toBeDefined();
      expect(license.tier).toBe(getLicenseTier(license.name));
      expect(license.commercialUse).toBe(isCommercialLicense(license.name));
    }
    for (const model of models) {
      if (!model.license) continue;
      const page = getLicenseByName(model.license);
      expect(page?.tier).toBe(getLicenseTier(model.license));
      expect(page?.commercialUse).toBe(isCommercialLicense(model.license));
    }
  });

  it.each([
    ["minimax-h3", "MiniMax H3 Community"],
    ["minimax-h3-image", "MiniMax-H3-Image Community"],
  ])("%s ships under %s, restricted by territory", (id, license) => {
    expect(byId(id).license).toBe(license);
    expect(getLicenseByName(license)?.tier).toBe("restricted");
    expect(getLicenseTier(license)).toBe("restricted");
  });

  it.each([
    ["kimi-k2.7-code", "Modified MIT"],
    ["kimi-k3.1-pro", "Kimi K3.1 Pro"],
    ["minimax-m3", "MiniMax Community"],
    ["minimax-m3.1-flash", "MiniMax Community"],
    ["qwen3.8-flash-next", "Qwen Community 1.0"],
    ["mistral-5-nano-preview", "Mistral 5 Ecosystem"],
    ["mistral-5-flash-preview", "Mistral 5 Ecosystem"],
    ["glm-5.4", "GLM-5.4"],
    ["hy4.1-flash", "Tencent Hy"],
    ["ergo", "Amazon Ergo"],
    ["ltx-2.5", "LTX-2.x Community"],
    ["flux3-image-klein", "FLUX Kommunity"],
    ["ideogram-4.6-dev", "Ideogram 4.6 Non-Commercial"],
    ["mistral-large-4", "Mistral Ecosystem"],
    ["muse-spark-open", "Muse"],
  ])("%s ships under %s, a commercial license with conditions", (id, license) => {
    const model = byId(id);
    expect(model.license).toBe(license);
    expect(getLicenseByName(license)).toBeDefined();
    expect(getLicenseTier(license)).toBe("partial");
    expect(isCommercialLicense(license)).toBe(true);
  });

  // Both NVIDIA texts confirm commercial use and add no acceptable use policy.
  // https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-nemotron-open-model-license/
  // https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-agreement/
  it.each([
    ["nemotron-3-super-120b-a12b", "NVIDIA Nemotron Open"],
    ["nemotron-3-nano-omni-30b-a3b", "NVIDIA Open Model Agreement"],
  ])("%s ships under %s, an open commercial license", (id, license) => {
    expect(byId(id).license).toBe(license);
    expect(getLicenseByName(license)?.tier).toBe("open");
    expect(getLicenseTier(license)).toBe("open");
    expect(isCommercialLicense(license)).toBe(true);
  });

  it.each([
    ["mimo-v2.6-flash", "xiaomi"],
    ["mellum-2.1-12b-a2.5b", "jetbrains"],
    ["minicpm5-15b-a2.5b", "openbmb"],
    ["moss-image-sft", "openmoss"],
    ["ling-3.3-flash", "ant-group"],
    ["intellect-4", "prime-intellect"],
    ["magi-2", "sand-ai"],
    ["ergo", "amazon"],
  ])("%s belongs to %s", (id, slug) => {
    expect(getCompanyByProvider(byId(id).provider)?.slug).toBe(slug);
  });
});

describe("runai engine requirements", () => {
  it.each([
    "inkling-2-mini",
    "muse-glimmer-1.5-30b",
    "qwen4-35b-a3b",
    "minicpm5-15b-a2.5b",
    "minicpm-o-5.5",
  ])("%s requires llama 1.2 and has a runai source", (id) => {
    expect(requiresLlama12(id)).toBe(true);
    expect(getRunaiSource(byId(id))).not.toBeNull();
  });
});

describe("decision models", () => {
  const ids = [
    "clef", "clef-flash", "clef-omni", "clef-2", "nemotron-3.5-decision-8b", "pplx-decider-v1.2", "pplx-decider-flash-v1.2",
    "d1-2b", "d1-omni-2b", "jev-35b", "jev-27b-vl", "laya",
    "strands-decider-2b", "strands-decider-e2b", "strands-decider-e4b", "strands-decider-12b", "strands-decider-26b-a4b",
  ];

  it.each(ids)("%s is listed under Decision, not as a chat or lightweight model", (id) => {
    const model = byId(id);
    expect(matchesUseCategory(model.useCase, model.paramsBillions, "decision")).toBe(true);
    expect(matchesUseCategory(model.useCase, model.paramsBillions, "text")).toBe(false);
    expect(matchesUseCategory(model.useCase, model.paramsBillions, "small")).toBe(false);
    expect(getCompanyByProvider(model.provider)).toBeDefined();
  });

  it("keeps small chat models in Lightweight", () => {
    const model = byId("lfm3-1.7b");
    expect(matchesUseCategory(model.useCase, model.paramsBillions, "small")).toBe(true);
  });
});

describe("catalog task pages", () => {
  it("only lists small language models as lightweight", () => {
    const lightweight = models.filter(m => matchesUseCategory(m.useCase, m.paramsBillions, "small"));
    expect(lightweight.length).toBeGreaterThan(0);
    for (const model of lightweight) {
      expect(model.paramsBillions).toBeLessThanOrEqual(5);
      expect(model.useCase.some(use => ["code", "reasoning", "chat"].includes(use))).toBe(true);
      expect(model.useCase.some(use => ["image", "video", "decision"].includes(use))).toBe(false);
    }
  });

  it("keeps coding filter URLs separate from general text", () => {
    expect(normalizeUseFilter("code")).toBe("code");
    expect(matchesUseCategory(["chat"], 8, normalizeUseFilter("code"))).toBe(false);
    expect(matchesUseCategory(["chat", "code"], 8, "code")).toBe(true);
  });
});
