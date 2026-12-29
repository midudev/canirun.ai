import { afterEach, describe, expect, it, vi } from "bun:test";
import {
  GPU_DB,
  APPLE_DB,
  MOBILE_GPU_DB,
  SBC_DB,
  getGPUCategory,
  cleanGPUName,
  matchGPU,
  matchJetsonAGXOrin,
  detectHardware,
  parseVRAMFromName,
  matchApple,
  isAppleSiliconCheck,
  isSanitizedRenderer,
  getSanitizedGpuFallback,
  getDisplayName,
  evaluateModel,
  estimateTokensPerSecond,
  memoryPercentage,
  memoryLevel,
  computeScore,
  scoreToGrade,
  evaluateModelComplete,
  applyOverrides,
  getDeviceOverrides,
  buildSelectOptions,
  DEVICE_CATEGORY_ORDER,
  type HardwareInfo,
  type ModelStatus,
} from "../src/lib/hardware";

import { buildGroupedDeviceOptions, populateSelect } from "../packages/compatibility/src/ui";
import { deviceKeyToSlug, slugToDeviceKey } from "../packages/compatibility/src/device-slugs";
import { resolveHardware } from "../src/lib/compatibility-api";

// ── Helpers ──────────────────────────────────────────────────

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

// ── GPU_DB integrity ─────────────────────────────────────────

describe("GPU_DB integrity", () => {
  it("every entry has positive vram, bw, and cores", () => {
    for (const [name, data] of Object.entries(GPU_DB)) {
      // iGPUs with shared memory can have vram=0
      expect(data.bw).toBeGreaterThan(0);
      expect(data.cores).toBeGreaterThan(0);
      if (data.vram < 0) throw new Error(`${name} has negative vram`);
    }
  });

  it("every GPU_DB entry has a valid category", () => {
    for (const name of Object.keys(GPU_DB)) {
      const cat = getGPUCategory(name);
      expect(cat).not.toBe("Other");
    }
  });

  it("every category returned by getGPUCategory exists in DEVICE_CATEGORY_ORDER", () => {
    const allCategories = new Set<string>();
    for (const name of Object.keys(GPU_DB)) {
      allCategories.add(getGPUCategory(name));
    }
    for (const cat of allCategories) {
      expect(DEVICE_CATEGORY_ORDER).toContain(cat);
    }
  });
});

// ── getGPUCategory ───────────────────────────────────────────

describe("getGPUCategory", () => {
  describe("NVIDIA consumer series", () => {
    it.each([
      ["RTX 5090", "NVIDIA RTX 50"],
      ["RTX 5080", "NVIDIA RTX 50"],
      ["RTX 5070 Ti", "NVIDIA RTX 50"],
      ["RTX 5070", "NVIDIA RTX 50"],
      ["RTX 5060 Ti", "NVIDIA RTX 50"],
      ["RTX 5050", "NVIDIA RTX 50"],
    ])("%s → %s", (name, expected) => {
      expect(getGPUCategory(name)).toBe(expected);
    });

    it.each([
      ["RTX 4090", "NVIDIA RTX 40"],
      ["RTX 4080 SUPER", "NVIDIA RTX 40"],
      ["RTX 4060 Ti", "NVIDIA RTX 40"],
    ])("%s → %s", (name, expected) => {
      expect(getGPUCategory(name)).toBe(expected);
    });

    it.each([
      ["RTX 3090", "NVIDIA RTX 30"],
      ["RTX 3080 Ti", "NVIDIA RTX 30"],
      ["RTX 3060", "NVIDIA RTX 30"],
    ])("%s → %s", (name, expected) => {
      expect(getGPUCategory(name)).toBe(expected);
    });

    it.each([
      ["RTX 2080 Ti", "NVIDIA RTX 20"],
      ["RTX 2060", "NVIDIA RTX 20"],
    ])("%s → %s", (name, expected) => {
      expect(getGPUCategory(name)).toBe(expected);
    });
  });

  describe("NVIDIA professional Ada — must NOT be classified as consumer", () => {
    it.each([
      ["RTX 6000 Ada", "NVIDIA Pro"],
      ["RTX 5880 Ada", "NVIDIA Pro"],
      ["RTX 5000 Ada", "NVIDIA Pro"],
      ["RTX 4500 Ada", "NVIDIA Pro"],
      ["RTX 4000 Ada", "NVIDIA Pro"],
      ["RTX 4000 SFF Ada", "NVIDIA Pro"],
      ["RTX 3500 Ada", "NVIDIA Pro"],
      ["RTX 2000 Ada", "NVIDIA Pro"],
    ])("%s → %s", (name, expected) => {
      expect(getGPUCategory(name)).toBe(expected);
    });
  });

  describe("NVIDIA professional Ampere / Turing", () => {
    it.each([
      ["RTX PRO 6000", "NVIDIA Pro"],
      ["RTX PRO 5000", "NVIDIA Pro"],
      ["RTX PRO 5000 72GB", "NVIDIA Pro"],
      ["RTX A6000", "NVIDIA Pro"],
      ["RTX A5500", "NVIDIA Pro"],
      ["RTX A5000", "NVIDIA Pro"],
      ["RTX A4500", "NVIDIA Pro"],
      ["RTX A4000", "NVIDIA Pro"],
      ["RTX A2000", "NVIDIA Pro"],
      ["Quadro RTX 8000", "NVIDIA Pro"],
      ["Quadro RTX 6000", "NVIDIA Pro"],
      ["Quadro RTX 5000", "NVIDIA Pro"],
      ["Quadro RTX 4000", "NVIDIA Pro"],
    ])("%s → %s", (name, expected) => {
      expect(getGPUCategory(name)).toBe(expected);
    });
  });

  describe("NVIDIA datacenter", () => {
    it.each([
      ["B200", "NVIDIA Datacenter"],
      ["H200", "NVIDIA Datacenter"],
      ["A100", "NVIDIA Datacenter"],
      ["A100 40GB", "NVIDIA Datacenter"],
      ["H100", "NVIDIA Datacenter"],
      ["GB300-WS", "NVIDIA Datacenter"],
      ["GB300", "NVIDIA Datacenter"],
      ["GH200", "NVIDIA Datacenter"],
      ["DGX Spark", "NVIDIA Datacenter"],
      ["L40S", "NVIDIA Datacenter"],
      ["L20", "NVIDIA Datacenter"],
      ["L4", "NVIDIA Datacenter"],
      ["A10", "NVIDIA Datacenter"],
      ["A10G", "NVIDIA Datacenter"],
      ["T4", "NVIDIA Datacenter"],
      ["Tesla P40", "NVIDIA Datacenter"],
      ["Tesla V100", "NVIDIA Datacenter"],
      ["Tesla V100 32GB", "NVIDIA Datacenter"],
    ])("%s → %s", (name, expected) => {
      expect(getGPUCategory(name)).toBe(expected);
    });
  });

  describe("NVIDIA GTX series", () => {
    it.each([
      ["GTX 1660 Ti", "NVIDIA GTX 16"],
      ["GTX 1650", "NVIDIA GTX 16"],
      ["GTX 1080 Ti", "NVIDIA GTX 10"],
      ["GTX 1060 6GB", "NVIDIA GTX 10"],
      ["GTX 980 Ti", "NVIDIA GTX 9"],
      ["GTX 950", "NVIDIA GTX 9"],
    ])("%s → %s", (name, expected) => {
      expect(getGPUCategory(name)).toBe(expected);
    });
  });

  describe("AMD GPUs", () => {
    it.each([
      ["RX 9070 XT", "AMD RX 9000"],
      ["RX 9060 XT", "AMD RX 9000"],
      ["RX 9060 XT 8GB", "AMD RX 9000"],
      ["RX 7900 XTX", "AMD RX 7000"],
      ["RX 6800 XT", "AMD RX 6000"],
      ["RX 5700 XT", "AMD RX 5000"],
      ["Radeon VII", "AMD Older"],
      ["Vega 64", "AMD Older"],
      ["Radeon 780M", "AMD Integrated"],
      ["Ryzen AI MAX+ 395", "AMD Integrated"],
      ["Radeon AI PRO R9700", "AMD Pro"],
    ])("%s → %s", (name, expected) => {
      expect(getGPUCategory(name)).toBe(expected);
    });
  });

  describe("Intel GPUs", () => {
    it.each([
      ["Arc A770", "Intel Arc"],
      ["Arc A750", "Intel Arc"],
      ["Arc Pro B60", "Intel Arc"],
      ["Arc Pro B70", "Intel Arc"],
      ["Iris Xe", "Intel Integrated"],
      ["UHD 770", "Intel Integrated"],
      ["Arc Graphics", "Intel Integrated"],
      ["Arc 140V", "Intel Integrated"],
      ["Arc 130T", "Intel Integrated"],
      ["Arc B390", "Intel Integrated"],
    ])("%s → %s", (name, expected) => {
      expect(getGPUCategory(name)).toBe(expected);
    });
  });
});

// ── matchGPU ─────────────────────────────────────────────────

describe("matchGPU", () => {
  it("matches exact GPU_DB entries", () => {
    const result = matchGPU("NVIDIA GeForce RTX 4090");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(24);
  });

  it("matches NVIDIA GB300 datacenter renderer strings", () => {
    const result = matchGPU("NVIDIA-GB300");
    expect(result).toEqual({ vram: 288, bw: 8000, cores: 20480 });
  });

  it("matches NVIDIA GB300-WS renderer strings", () => {
    const result = matchGPU("NVIDIA-GB300-WS");
    expect(result).toEqual({ vram: 252, bw: 7100, cores: 20480 });
  });

  it("RTX 5000 Ada — matches the 32GB pro card, not a consumer card", () => {
    const result = matchGPU("NVIDIA RTX 5000 Ada Generation/PCIe/SSE2");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(32);
    expect(result!.cores).toBe(12800);
  });

  it("RTX 5000 Ada — case-insensitive", () => {
    const result = matchGPU("nvidia rtx 5000 ada generation");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(32);
  });

  it("RTX 5090 is NOT confused with RTX 5000 Ada", () => {
    const result = matchGPU("NVIDIA GeForce RTX 5090/PCIe");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(32);
    expect(result!.cores).toBe(21760);
  });

  it.each([
    ["NVIDIA RTX PRO 5000 Blackwell", "RTX PRO 5000"],
    ["ANGLE (NVIDIA, NVIDIA RTX PRO 5000 Blackwell (0x00002BB3) Direct3D11 vs_5_0 ps_5_0, D3D11)", "RTX PRO 5000"],
    ["NVIDIA RTX PRO 5000 72GB Blackwell", "RTX PRO 5000 72GB"],
  ])("matches RTX PRO 5000 %s → %s", (renderer, name) => {
    expect(matchGPU(renderer)).toEqual(GPU_DB[name]);
  });

  it("RTX PRO 5000 72GB keeps the 48 GB card's bandwidth and cores", () => {
    expect(GPU_DB["RTX PRO 5000 72GB"]).toEqual({ ...GPU_DB["RTX PRO 5000"], vram: 72 });
  });

  it("RTX 4090 is NOT confused with RTX 4000 Ada", () => {
    const result = matchGPU("NVIDIA GeForce RTX 4090");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(24);
    expect(result!.cores).toBe(16384);
  });

  it("prefers longest match (RTX 4080 SUPER over RTX 4080)", () => {
    const result = matchGPU("NVIDIA GeForce RTX 4080 SUPER");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(16);
    expect(result!.cores).toBe(10240);
  });

  it("matches laptop variants", () => {
    const result = matchGPU("NVIDIA GeForce RTX 4090 Laptop GPU");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(16);
  });

  it("matches AMD GPUs", () => {
    const result = matchGPU("AMD Radeon RX 7900 XTX");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(24);
  });

  it("RX 9060 XT defaults to the 16 GB SKU when size is omitted", () => {
    const result = matchGPU("AMD Radeon RX 9060 XT");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(16);
    expect(result!.bw).toBe(320);
    expect(result!.cores).toBe(2048);
  });

  it("RX 9060 XT 8GB matches the 8 GB SKU over the default 16 GB entry", () => {
    const result = matchGPU("AMD Radeon RX 9060 XT 8GB");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(8);
    expect(result!.bw).toBe(320);
    expect(result!.cores).toBe(2048);
  });

  it("matches Intel Arc", () => {
    const result = matchGPU("Intel(R) Arc(TM) A770 Graphics");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(16);
  });

  it("matches Intel Arc Pro B60", () => {
    const result = matchGPU("Intel(R) Arc(TM) Pro B60 Graphics");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(24);
    expect(result!.bw).toBe(456);
    expect(result!.cores).toBe(2560);
  });

  it("matches Intel Arc Pro B70", () => {
    const result = matchGPU("Intel Arc Pro B70");
    expect(result).not.toBeNull();
    expect(result!.vram).toBe(32);
    expect(result!.bw).toBe(608);
    expect(result!.cores).toBe(4096);
  });

  it.each([
    ["ANGLE (Intel, Intel(R) Arc(TM) Graphics (0x00007D55) Direct3D11 vs_5_0 ps_5_0, D3D11)", "Arc Graphics"],
    ["Mesa Intel(R) Arc(tm) Graphics (MTL)", "Arc Graphics"],
    ["ANGLE (Intel, Intel(R) Arc(TM) 140V GPU (0x000064A0) Direct3D11 vs_5_0 ps_5_0, D3D11)", "Arc 140V"],
    ["Intel(R) Arc(TM) 130V GPU", "Arc 130V"],
    ["Intel(R) Arc(TM) 140T GPU", "Arc 140T"],
    ["Intel(R) Arc(TM) 130T GPU", "Arc 130T"],
    ["Intel(R) Arc(TM) B390 GPU", "Arc B390"],
    ["Intel(R) Arc(TM) B370 GPU", "Arc B370"],
  ])("matches Core Ultra iGPU %s → %s", (renderer, name) => {
    expect(matchGPU(renderer)).toEqual(GPU_DB[name]);
    expect(GPU_DB[name]!.vram).toBe(0);
  });

  it("does not confuse discrete Arc cards with the Core Ultra iGPUs", () => {
    expect(matchGPU("Intel(R) Arc(TM) A770 Graphics")).toEqual(GPU_DB["Arc A770"]);
    expect(matchGPU("Intel(R) Arc(TM) B580 Graphics")).toEqual(GPU_DB["Arc B580"]);
  });

  it("returns null for unknown GPUs", () => {
    expect(matchGPU("Some Unknown GPU")).toBeNull();
  });

  describe("real-world Linux renderer strings", () => {
    it("NVIDIA proprietary driver format", () => {
      const result = matchGPU("NVIDIA RTX 5000 Ada Generation/PCIe/SSE2");
      expect(result).not.toBeNull();
      expect(result!.vram).toBe(32);
    });

    it("Mesa/NVIDIA format", () => {
      const result = matchGPU("NV198 (RTX 4090)");
      expect(result).not.toBeNull();
      expect(result!.vram).toBe(24);
    });

    it("ANGLE wrapper format (Windows/Chrome)", () => {
      const result = matchGPU("ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Direct3D11 vs_5_0)");
      expect(result).not.toBeNull();
      expect(result!.vram).toBe(10);
    });
  });
});

// ── parseVRAMFromName ────────────────────────────────────────

describe("parseVRAMFromName", () => {
  it("parses '(16 GB)' format", () => {
    expect(parseVRAMFromName("NVIDIA GeForce RTX 4060 Ti (16 GB)")).toBe(16);
  });

  it("parses '16GB' without parens", () => {
    expect(parseVRAMFromName("RTX 4060 Ti 16GB")).toBe(16);
  });

  it("parses '8 GB' with space", () => {
    expect(parseVRAMFromName("RTX 3060 8 GB")).toBe(8);
  });

  it("returns null when no VRAM info", () => {
    expect(parseVRAMFromName("NVIDIA GeForce RTX 4090")).toBeNull();
  });

  it("rejects unreasonable values (>128)", () => {
    expect(parseVRAMFromName("GPU 256GB")).toBeNull();
  });
});

// ── cleanGPUName ─────────────────────────────────────────────

describe("cleanGPUName", () => {
  it("normalizes whitespace when removing renderer, VRAM and driver details", () => {
    expect(cleanGPUName("  ANGLE ( AMD,  AMD Radeon\tRX 7900 XTX (24  GB),  Vulkan 1.3 )  ")).toBe("AMD Radeon RX 7900 XTX");
    expect(cleanGPUName("NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0")).toBe("NVIDIA GeForce RTX 4070");
    expect(isSanitizedRenderer("Radeon HD 3200 Graphics,  OR SIMILAR   ")).toBe(true);
  });

  it("strips ANGLE wrapper", () => {
    expect(cleanGPUName("ANGLE (NVIDIA GeForce RTX 4090, Direct3D11)")).toBe(
      "NVIDIA GeForce RTX 4090"
    );
  });

  it("strips OpenGL suffix", () => {
    expect(cleanGPUName("NVIDIA GeForce RTX 3080, OpenGL 4.6")).toBe(
      "NVIDIA GeForce RTX 3080"
    );
  });

  it("strips VRAM from name (ANGLE-wrapped)", () => {
    expect(cleanGPUName("ANGLE (NVIDIA GeForce RTX 4060 Ti (16 GB), Direct3D11)")).toBe(
      "NVIDIA GeForce RTX 4060 Ti"
    );
  });

  it("strips inline VRAM without parens", () => {
    expect(cleanGPUName("NVIDIA GeForce RTX 3060 12GB")).toBe(
      "NVIDIA GeForce RTX 3060"
    );
  });

  it("strips hex IDs (ANGLE-wrapped)", () => {
    expect(cleanGPUName("ANGLE (NVIDIA (0x2684), Direct3D11)")).toBe("NVIDIA");
  });

  it("extracts Apple chip from Metal renderer", () => {
    const result = cleanGPUName("Apple — Apple M3 Max");
    expect(result).toContain("M3 Max");
  });
});

// ── Apple Silicon detection ──────────────────────────────────

describe("catalog additions and shared memory", () => {
  it("lists the Radeon AI PRO R9700 from AMD's specs", () => {
    expect(GPU_DB["Radeon AI PRO R9700"]).toEqual({ vram: 32, bw: 640, cores: 4096 });
    expect(matchGPU("AMD Radeon AI PRO R9700")?.vram).toBe(32);
    expect(getDeviceOverrides("gpu:Radeon AI PRO R9700")).toMatchObject({
      estimatedVRAM: 32,
      memoryBandwidth: 640,
      isUnifiedMemory: false,
    });
  });

  it("adds the BC-250 as a shared-memory APU", () => {
    expect(GPU_DB["BC-250"]).toEqual({ vram: 0, bw: 357, cores: 1536 });
    expect(getGPUCategory("BC-250")).toBe("AMD Integrated");
    expect(matchGPU("AMD BC-250 (RADV GFX1013)")).toEqual({ vram: 0, bw: 357, cores: 1536 });
    expect(getDeviceOverrides("gpu:BC-250")).toMatchObject({
      ramGB: 16,
      memoryBandwidth: 357,
      estimatedVRAM: null,
      isUnifiedMemory: true,
    });
  });

  it("treats catalog iGPUs as one shared pool", () => {
    expect(getDeviceOverrides("gpu:Vega 7")).toMatchObject({
      ramGB: 16,
      memoryBandwidth: 51,
      estimatedVRAM: null,
      isUnifiedMemory: true,
    });
    expect(applyOverrides(makeHW({ systemRAM: 32 }), getDeviceOverrides("gpu:Vega 7")!).systemRAM).toBeNull();
    const hw = makeHW({
      isUnifiedMemory: true,
      totalUsableRAM: 32,
      ramGB: 32,
      estimatedVRAM: null,
      memoryBandwidth: 26,
    });
    expect(evaluateModel(16, hw)).toBe("can-run");
    expect(evaluateModel(20, hw)).toBe("tight");
    expect(evaluateModel(30, hw)).toBe("cannot-run");
  });

  it("scales fit and bandwidth across identical GPUs", () => {
    const one = makeHW({ estimatedVRAM: 16, memoryBandwidth: 1000, systemRAM: null });
    const two = makeHW({ estimatedVRAM: 16, memoryBandwidth: 1000, systemRAM: null, gpuCount: 2 });
    expect(evaluateModel(24, one)).toBe("cannot-run");
    expect(evaluateModel(24, two)).toBe("can-run");
    expect(estimateTokensPerSecond(10, two)).toBe((estimateTokensPerSecond(10, one) ?? 0) * 2);
  });

  it("does not scale a shared-memory device by GPU count", () => {
    const hw = makeHW({
      isUnifiedMemory: true,
      totalUsableRAM: 16,
      memoryBandwidth: 50,
      estimatedVRAM: 16,
      gpuCount: 4,
    });
    expect(evaluateModel(20, hw)).toBe("cannot-run");
    expect(estimateTokensPerSecond(8, hw)).toBe(estimateTokensPerSecond(8, { ...hw, gpuCount: 1 }));
  });
});

describe("isAppleSiliconCheck", () => {
  it("detects Apple M1", () => {
    expect(isAppleSiliconCheck("Apple M1")).toBe(true);
  });

  it("detects Apple M4 Max", () => {
    expect(isAppleSiliconCheck("Apple M4 Max")).toBe(true);
  });

  it("detects Apple M6", () => {
    expect(isAppleSiliconCheck("Apple M6")).toBe(true);
  });

  it("detects Apple M5 Ultra", () => {
    expect(isAppleSiliconCheck("Apple M5 Ultra")).toBe(true);
  });

  it("detects generic Apple GPU", () => {
    expect(isAppleSiliconCheck("Apple GPU")).toBe(true);
  });

  it("rejects non-Apple renderers", () => {
    expect(isAppleSiliconCheck("NVIDIA GeForce RTX 4090")).toBe(false);
  });
});

describe("matchApple", () => {
  it("uses the M4 Max memory bus that goes with each configuration", () => {
    expect(matchApple("Apple M4 Max")).toEqual({ ram: 36, bw: 410, cpuCores: 14, gpuCores: 32 });
    expect(matchApple("Apple M4 Max", { ram: 36 })?.bw).toBe(410);
    expect(matchApple("Apple M4 Max", { ram: 64 })?.bw).toBe(546);
    expect(matchApple("Apple M4 Max", { cpuCores: 16 })?.gpuCores).toBe(40);
  });

  it("matches M3 Max with correct base RAM", () => {
    const result = matchApple("Apple M3 Max");
    expect(result).not.toBeNull();
    expect(result!.ram).toBe(APPLE_DB["m3 max"].ram);
    expect(result!.bw).toBe(APPLE_DB["m3 max"].bw);
  });

  it("matches M1 basic", () => {
    const result = matchApple("Apple M1");
    expect(result).not.toBeNull();
    expect(result!.ram).toBe(APPLE_DB["m1"].ram);
  });

  it("matches M4 Pro", () => {
    const result = matchApple("Apple M4 Pro");
    expect(result).not.toBeNull();
    expect(result!.ram).toBe(APPLE_DB["m4 pro"].ram);
  });

  it("matches M6", () => {
    const result = matchApple("Apple M6");
    expect(result).not.toBeNull();
    expect(result!.ram).toBe(APPLE_DB["m6"].ram);
    expect(result!.bw).toBe(APPLE_DB["m6"].bw);
  });

  it("matches M5 Ultra instead of base M5", () => {
    const result = matchApple("Apple M5 Ultra");
    expect(result).not.toBeNull();
    expect(result!.ram).toBe(APPLE_DB["m5 ultra"].ram);
    expect(result!.bw).toBe(APPLE_DB["m5 ultra"].bw);
  });

  it("falls back to M1 for unknown Apple chip", () => {
    const result = matchApple("Apple M99");
    expect(result).not.toBeNull();
    expect(result!.ram).toBe(APPLE_DB["m1"].ram);
  });

  it("returns null for non-Apple", () => {
    expect(matchApple("NVIDIA RTX 4090")).toBeNull();
  });

  it("every APPLE_DB chip is matchable", () => {
    for (const chip of Object.keys(APPLE_DB)) {
      const result = matchApple(`Apple ${chip}`);
      expect(result).not.toBeNull();
    }
  });
});

// ── evaluateModel ────────────────────────────────────────────

describe("evaluateModel", () => {
  describe("discrete GPU (VRAM-based)", () => {
    const hw = makeHW({ estimatedVRAM: 16, memoryBandwidth: 960, systemRAM: 64 });

    it("can-run when model fits comfortably (<=85% VRAM)", () => {
      expect(evaluateModel(12, hw)).toBe("can-run");
    });

    it("tight when model is close to VRAM limit (85-110%)", () => {
      expect(evaluateModel(15, hw)).toBe("tight");
    });

    it("can-run-slow when model exceeds VRAM but fits via offloading", () => {
      expect(evaluateModel(40, hw)).toBe("can-run-slow");
    });

    it("cannot-run when model exceeds VRAM+RAM", () => {
      expect(evaluateModel(100, hw)).toBe("cannot-run");
    });
  });

  describe("discrete GPU without system RAM — no offloading", () => {
    const hw = makeHW({ estimatedVRAM: 16, memoryBandwidth: 960, systemRAM: null });

    it("cannot-run when model exceeds VRAM (no offloading available)", () => {
      expect(evaluateModel(20, hw)).toBe("cannot-run");
    });
  });

  describe("offloading only when systemRAM > estimatedVRAM", () => {
    const hw = makeHW({ estimatedVRAM: 16, memoryBandwidth: 960, systemRAM: 8 });

    it("no offloading when systemRAM <= estimatedVRAM", () => {
      expect(evaluateModel(20, hw)).toBe("cannot-run");
    });
  });

  describe("Apple Silicon (unified memory)", () => {
    const hw = makeHW({ isAppleSilicon: true, totalUsableRAM: 36 });

    it("can-run when model fits in ~52.5% of unified memory", () => {
      expect(evaluateModel(15, hw)).toBe("can-run");
    });

    it("tight between 52.5% and 75%", () => {
      expect(evaluateModel(25, hw)).toBe("tight");
    });

    it("cannot-run when exceeds 75%", () => {
      expect(evaluateModel(30, hw)).toBe("cannot-run");
    });
  });

  describe("mobile (Android)", () => {
    const hw = makeHW({ isMobile: true, platform: "Android", totalUsableRAM: 8 });

    it("can-run for small models", () => {
      expect(evaluateModel(2, hw)).toBe("can-run");
    });

    it("cannot-run for large models", () => {
      expect(evaluateModel(6, hw)).toBe("cannot-run");
    });
  });

  describe("mobile (iOS)", () => {
    const hw = makeHW({ isMobile: true, platform: "iOS", totalUsableRAM: 8 });

    it("uses stricter iOS factor (50% vs 55%)", () => {
      expect(evaluateModel(2, hw)).toBe("can-run");
      expect(evaluateModel(5, hw)).toBe("cannot-run");
    });
  });

  describe("fallback (no GPU, just RAM)", () => {
    const hw = makeHW({ totalUsableRAM: 16 });

    it("can-run when model fits comfortably in RAM", () => {
      expect(evaluateModel(6, hw)).toBe("can-run");
    });

    it("cannot-run when model exceeds usable RAM", () => {
      expect(evaluateModel(14, hw)).toBe("cannot-run");
    });
  });

  it("returns unknown when no memory info available", () => {
    const hw = makeHW({});
    expect(evaluateModel(8, hw)).toBe("unknown");
  });
});

// ── estimateTokensPerSecond ──────────────────────────────────

describe("estimateTokensPerSecond", () => {
  it("returns null without bandwidth info", () => {
    const hw = makeHW({});
    expect(estimateTokensPerSecond(8, hw)).toBeNull();
  });

  it("desktop GPU: bandwidth/modelSize * 0.70", () => {
    const hw = makeHW({ memoryBandwidth: 960, estimatedVRAM: 24 });
    const toks = estimateTokensPerSecond(8, hw)!;
    expect(toks).toBe(Math.round((960 / 8) * 0.70));
  });

  it("Apple Silicon: efficiency 0.65", () => {
    const hw = makeHW({ memoryBandwidth: 200, isAppleSilicon: true });
    const toks = estimateTokensPerSecond(8, hw)!;
    expect(toks).toBe(Math.round((200 / 8) * 0.65));
  });

  it("mobile: efficiency 0.40", () => {
    const hw = makeHW({ memoryBandwidth: 100, isMobile: true });
    const toks = estimateTokensPerSecond(4, hw)!;
    expect(toks).toBe(Math.round((100 / 4) * 0.40));
  });

  it("offloading path gives lower tok/s than full VRAM", () => {
    const hw = makeHW({ memoryBandwidth: 960, estimatedVRAM: 16, systemRAM: 64 });
    const fullVRAM = estimateTokensPerSecond(12, hw)!;
    const offloaded = estimateTokensPerSecond(24, hw)!;
    expect(offloaded).toBeLessThan(fullVRAM);
    expect(offloaded).toBeGreaterThan(0);
  });
});

// ── memoryPercentage ─────────────────────────────────────────

describe("memoryPercentage", () => {
  it("discrete GPU: % of VRAM", () => {
    const hw = makeHW({ estimatedVRAM: 16 });
    expect(memoryPercentage(8, hw)).toBe(50);
  });

  it("Apple Silicon: % of unified memory", () => {
    const hw = makeHW({ isAppleSilicon: true, totalUsableRAM: 32 });
    expect(memoryPercentage(16, hw)).toBe(50);
  });

  it("can exceed 100%", () => {
    const hw = makeHW({ estimatedVRAM: 8 });
    expect(memoryPercentage(12, hw)).toBe(150);
  });

  it("returns null when no memory info", () => {
    expect(memoryPercentage(8, makeHW({}))).toBeNull();
  });
});

describe("memoryLevel", () => {
  // The meter must agree with the fit label: the percentage is measured
  // against different pools, each with its own limits.
  const levelFor = (vramNeeded: number, hw: HardwareInfo) =>
    memoryLevel(evaluateModel(vramNeeded, hw), memoryPercentage(vramNeeded, hw)!);

  it("Apple Silicon: a tight fit is tight even below 75% of unified memory", () => {
    const hw = makeHW({ isAppleSilicon: true, totalUsableRAM: 16 });
    expect(evaluateModel(9, hw)).toBe("tight");
    expect(memoryPercentage(9, hw)).toBe(56);
    expect(levelFor(9, hw)).toBe("tight");
  });

  it("mobile: a model that cannot run is over even below 100% of RAM", () => {
    const hw = makeHW({ isMobile: true, platform: "Android", totalUsableRAM: 8 });
    expect(evaluateModel(4.6, hw)).toBe("cannot-run");
    expect(memoryPercentage(4.6, hw)).toBe(57);
    expect(levelFor(4.6, hw)).toBe("over");
  });

  it("discrete GPU: a tight fit just over 100% of VRAM is tight, not over", () => {
    const hw = makeHW({ estimatedVRAM: 12 });
    expect(evaluateModel(12.6, hw)).toBe("tight");
    expect(levelFor(12.6, hw)).toBe("tight");
  });

  it("discrete GPU: CPU offload is offload", () => {
    const hw = makeHW({ estimatedVRAM: 8, systemRAM: 32 });
    expect(evaluateModel(12, hw)).toBe("can-run-slow");
    expect(levelFor(12, hw)).toBe("offload");
  });

  it("discrete GPU: keeps the 75% warning for models that fit", () => {
    const hw = makeHW({ estimatedVRAM: 16 });
    expect(levelFor(8, hw)).toBe("ok");
    expect(levelFor(13, hw)).toBe("tight");
    expect(levelFor(20, hw)).toBe("over");
  });
});

// ── computeScore & scoreToGrade ──────────────────────────────

describe("computeScore", () => {
  it("returns 0 for cannot-run", () => {
    expect(computeScore("cannot-run", 50, 7)).toBe(0);
  });

  it("returns 0 for unknown", () => {
    expect(computeScore("unknown", null, 7)).toBe(0);
  });

  it("higher tok/s gives higher score", () => {
    const fast = computeScore("can-run", 80, 7, 30);
    const slow = computeScore("can-run", 10, 7, 80);
    expect(fast).toBeGreaterThan(slow);
  });

  it("can-run-slow applies 0.60 multiplier (lower than tight's 0.75)", () => {
    const tightScore = computeScore("tight", 20, 7, 50);
    const slowScore = computeScore("can-run-slow", 20, 7, 50);
    expect(slowScore).toBeLessThan(tightScore);
  });
});

describe("scoreToGrade", () => {
  it("cannot-run always gets F", () => {
    expect(scoreToGrade(100, "cannot-run")).toBe("F");
  });

  it("unknown always gets ?", () => {
    expect(scoreToGrade(100, "unknown")).toBe("?");
  });

  it("can-run-slow caps at C", () => {
    expect(scoreToGrade(90, "can-run-slow")).toBe("C");
  });

  it("can-run-slow with low score gets D", () => {
    expect(scoreToGrade(30, "can-run-slow")).toBe("D");
  });

  it("S grade for score >= 85", () => {
    expect(scoreToGrade(85, "can-run")).toBe("S");
  });

  it("A grade for score >= 70", () => {
    expect(scoreToGrade(70, "can-run")).toBe("A");
  });

  it("B grade for score >= 55", () => {
    expect(scoreToGrade(55, "can-run")).toBe("B");
  });

  it("F grade for very low score", () => {
    expect(scoreToGrade(5, "can-run")).toBe("F");
  });
});

// ── evaluateModelComplete ────────────────────────────────────

describe("evaluateModelComplete", () => {
  it("returns all fields", () => {
    const hw = makeHW({ estimatedVRAM: 24, memoryBandwidth: 1008 });
    const result = evaluateModelComplete(8, hw, 7);
    expect(result).toHaveProperty("status");
    expect(result).toHaveProperty("toksPerSec");
    expect(result).toHaveProperty("memPct");
    expect(result).toHaveProperty("score");
    expect(result).toHaveProperty("grade");
  });

  it("RTX 5080 16GB + 64GB RAM — 18GB model gets can-run-slow", () => {
    const hw = makeHW({ estimatedVRAM: 16, memoryBandwidth: 960, systemRAM: 64 });
    const result = evaluateModelComplete(18.6, hw, 32);
    expect(result.status).toBe("can-run-slow");
    expect(["C", "D"]).toContain(result.grade);
  });

  it("RTX 4090 24GB — 8GB model runs great", () => {
    const hw = makeHW({ estimatedVRAM: 24, memoryBandwidth: 1008 });
    const result = evaluateModelComplete(8, hw, 14);
    expect(result.status).toBe("can-run");
    expect(["S", "A"]).toContain(result.grade);
  });

  it("uses total memory for MoE fit and active parameters for throughput", () => {
    const hw = makeHW({
      estimatedVRAM: 24,
      memoryBandwidth: 1008,
      systemRAM: 64,
    });
    const denseEstimate = evaluateModelComplete(20, hw, 35);
    const moeEstimate = evaluateModelComplete(20, hw, 35, {
      activeParamsBillions: 3,
    });

    expect(moeEstimate.status).toBe(denseEstimate.status);
    expect(moeEstimate.memPct).toBe(denseEstimate.memPct);
    expect(moeEstimate.toksPerSec!).toBeGreaterThan(denseEstimate.toksPerSec!);
  });

  it("penalizes MoE throughput when expert weights are offloaded to CPU", () => {
    const fullGpu = makeHW({
      estimatedVRAM: 24,
      memoryBandwidth: 1008,
      systemRAM: 64,
    });
    const cpuOffload = makeHW({
      estimatedVRAM: 12,
      memoryBandwidth: 1008,
      systemRAM: 64,
    });
    const options = { activeParamsBillions: 3 };
    const gpuEstimate = evaluateModelComplete(20, fullGpu, 35, options);
    const offloadEstimate = evaluateModelComplete(20, cpuOffload, 35, options);

    expect(offloadEstimate.status).toBe("can-run-slow");
    expect(offloadEstimate.toksPerSec!).toBeLessThan(gpuEstimate.toksPerSec!);
  });

  it("uses total VRAM for MoE fit and active parameters for speed", () => {
    const hw = makeHW({
      isAppleSilicon: true,
      totalUsableRAM: 24,
      memoryBandwidth: 273,
    });
    const denseEstimate = evaluateModelComplete(17, hw, 30);
    const moeEstimate = evaluateModelComplete(17, hw, 30, {
      activeParamsBillions: 3.3,
    });
    expect(moeEstimate.status).toBe(denseEstimate.status);
    expect(moeEstimate.memPct).toBe(denseEstimate.memPct);
    expect(moeEstimate.toksPerSec!).toBeGreaterThan(denseEstimate.toksPerSec! * 3);
  });
});

// ── applyOverrides ───────────────────────────────────────────

describe("applyOverrides", () => {
  const base = makeHW({
    estimatedVRAM: 16,
    systemRAM: 8,
    ramGB: 16,
    memoryBandwidth: 960,
  });

  it("returns base hw when no overrides", () => {
    const result = applyOverrides(base, {});
    expect(result.estimatedVRAM).toBe(16);
    expect(result.systemRAM).toBe(8);
  });

  it("overrides systemRAM", () => {
    const result = applyOverrides(base, { systemRAM: 64 });
    expect(result.systemRAM).toBe(64);
    expect(result.estimatedVRAM).toBe(16);
  });

  it("overrides ramGB and totalUsableRAM together", () => {
    const result = applyOverrides(base, { ramGB: 32 });
    expect(result.ramGB).toBe(32);
    expect(result.totalUsableRAM).toBe(32);
  });

  it("overrides multiple fields", () => {
    const result = applyOverrides(base, {
      ramGB: 24,
      systemRAM: 128,
      memoryBandwidth: 1008,
    });
    expect(result.ramGB).toBe(24);
    expect(result.systemRAM).toBe(128);
    expect(result.memoryBandwidth).toBe(1008);
  });
});

// ── getDeviceOverrides ───────────────────────────────────────

describe("getDeviceOverrides", () => {
  it("returns null for invalid key", () => {
    expect(getDeviceOverrides("invalid:foo")).toBeNull();
  });

  it("apple: returns correct Apple Silicon data", () => {
    const result = getDeviceOverrides("apple:m3 max");
    expect(result).not.toBeNull();
    expect(result!.isAppleSilicon).toBe(true);
    expect(result!.estimatedVRAM).toBeNull();
    expect(result!.ramGB).toBe(APPLE_DB["m3 max"].ram);
  });

  it("gpu: returns correct discrete GPU data", () => {
    const result = getDeviceOverrides("gpu:RTX 5000 Ada");
    expect(result).not.toBeNull();
    expect(result!.isAppleSilicon).toBe(false);
    expect(result!.estimatedVRAM).toBe(32);
    expect(result!.ramGB).toBe(32);
  });

  it("gpu: RTX 4090", () => {
    const result = getDeviceOverrides("gpu:RTX 4090");
    expect(result).not.toBeNull();
    expect(result!.estimatedVRAM).toBe(24);
  });

  it("mobile: returns mobile data", () => {
    const firstMobile = Object.keys(MOBILE_GPU_DB)[0];
    const result = getDeviceOverrides(`mobile:${firstMobile}`);
    expect(result).not.toBeNull();
    expect(result!.isMobile).toBe(true);
  });

  it("sbc: returns SBC data", () => {
    const firstSBC = Object.keys(SBC_DB)[0];
    const result = getDeviceOverrides(`sbc:${firstSBC}`);
    expect(result).not.toBeNull();
    expect(result!.estimatedVRAM).toBeNull();
  });
});

// ── buildSelectOptions ───────────────────────────────────────

describe("buildSelectOptions", () => {
  it("includes presets sorted", () => {
    const result = buildSelectOptions([16, 8, 32], null);
    expect(result).toEqual([8, 16, 32]);
  });

  it("adds detected value if not in presets", () => {
    const result = buildSelectOptions([8, 16, 32], 24);
    expect(result).toContain(24);
    expect(result).toEqual([8, 16, 24, 32]);
  });

  it("does not duplicate if detected is already in presets", () => {
    const result = buildSelectOptions([8, 16, 32], 16);
    expect(result).toEqual([8, 16, 32]);
  });

  it("ignores null/zero detected", () => {
    const result = buildSelectOptions([8, 16], null);
    expect(result).toEqual([8, 16]);
  });
});

// ── Integration: specific user scenarios ─────────────────────

describe("real-world scenarios", () => {
  it("RTX 5000 Ada 32GB user (Andres's bug)", () => {
    const gpu = matchGPU("NVIDIA RTX 5000 Ada Generation/PCIe/SSE2");
    expect(gpu).not.toBeNull();
    expect(gpu!.vram).toBe(32);
    expect(getGPUCategory("RTX 5000 Ada")).toBe("NVIDIA Pro");
  });

  it("RTX 5080 16GB + 64GB RAM — can offload a 32B Q4 model", () => {
    const hw = makeHW({ estimatedVRAM: 16, memoryBandwidth: 960, systemRAM: 64 });
    const qwen32bQ4 = 18.6;
    const result = evaluateModel(qwen32bQ4, hw);
    expect(result).toBe("can-run-slow");
  });

  it("M3 Max 128GB — big model fits in unified memory", () => {
    const hw = makeHW({ isAppleSilicon: true, totalUsableRAM: 128, memoryBandwidth: 408 });
    const result = evaluateModel(60, hw);
    expect(result).toBe("can-run");
  });

  it("GTX 1060 6GB — small model runs, big model doesn't", () => {
    const gpu = matchGPU("NVIDIA GeForce GTX 1060 6GB");
    expect(gpu).not.toBeNull();
    expect(gpu!.vram).toBe(6);

    const hw = makeHW({ estimatedVRAM: 6, memoryBandwidth: 192 });
    expect(evaluateModel(3, hw)).toBe("can-run");
    expect(evaluateModel(8, hw)).toBe("cannot-run");
  });
});


describe("Jetson AGX Orin shared memory", () => {
  it("makes every Jetson profile selectable and addressable by device URL", () => {
    const options = buildGroupedDeviceOptions()["SBC / Embedded"]!;
    const names = Object.keys(SBC_DB).filter((name) => name.includes("Jetson"));
    expect(names).toHaveLength(3);
    for (const name of names) {
      const key = `sbc:${name}`;
      expect(options.some((option) => option.value === key)).toBe(true);
      expect(slugToDeviceKey(deviceKeyToSlug(key))).toBe(key);
    }
  });

  it.each([
    ["NVIDIA Jetson AGX Orin (32 GB)", 32, 1792],
    ["NVIDIA Jetson AGX Orin (64 GB)", 64, 2048],
    ["NVIDIA Jetson AGX Orin Industrial (64 GB)", 64, 2048],
  ])("%s uses one memory pool", (name, ram, cores) => {
    const overrides = getDeviceOverrides(`sbc:${name}`)!;
    // Switch from a discrete GPU with additional system RAM and multiple GPUs.
    const hw = applyOverrides(makeHW({ estimatedVRAM: 24, systemRAM: 128, gpuCount: 4 }), overrides);
    expect(hw.totalUsableRAM).toBe(ram);
    expect(hw.deviceName).toBe(name);
    expect(hw.gpuCores).toBe(cores);
    expect(hw.memoryBandwidth).toBe(204.8);
    expect(hw.estimatedVRAM).toBeNull();
    expect(hw.systemRAM).toBeNull();
    expect(hw.isUnifiedMemory).toBe(true);
    expect(hw.isSbc).toBe(true);
    expect(evaluateModel(ram * 0.5, hw)).toBe("can-run");
    expect(evaluateModel(ram * 0.7, hw)).toBe("tight");
    expect(evaluateModel(ram * 0.8, hw)).toBe("cannot-run");
    expect(estimateTokensPerSecond(4, { ...hw, gpuCount: 4 }))
      .toBe(estimateTokensPerSecond(4, hw));
  });

  it("recognizes explicit names without guessing RAM from the family", () => {
    expect(matchJetsonAGXOrin("NVIDIA Jetson AGX Orin"))
      .toMatchObject({ ram: null, gpuCores: null, bw: 204.8 });
    expect(matchJetsonAGXOrin("ANGLE (NVIDIA, Jetson AGX Orin 32GB, OpenGL)"))
      .toMatchObject({ ram: 32, gpuCores: 1792 });
    expect(matchJetsonAGXOrin("NVIDIA Jetson AGX Orin 64GB"))
      .toMatchObject({ ram: 64, gpuCores: 2048 });
  });

  it.each(["NVIDIA Tegra", "NVIDIA Orin", "Orin NX 16GB", "Orin Nano 8GB", "NVIDIA RTX 4090"])(
    "does not identify ambiguous or unrelated renderer %s as AGX Orin",
    (renderer) => expect(matchJetsonAGXOrin(renderer)).toBeNull(),
  );

  it("resolves Jetson AGX Orin in the public compatibility API", () => {
    const resolved64 = resolveHardware({ gpu: { name: "NVIDIA Jetson AGX Orin 64GB" } });
    expect(resolved64.ok).toBe(true);
    if (resolved64.ok) {
      expect(resolved64.value.hw.isUnifiedMemory).toBe(true);
      expect(resolved64.value.hw.isSbc).toBe(true);
      expect(resolved64.value.hw.totalUsableRAM).toBe(64);
      expect(resolved64.value.hw.estimatedVRAM).toBeNull();
      expect(resolved64.value.hw.systemRAM).toBeNull();
      expect(resolved64.value.hw.memoryBandwidth).toBe(204.8);
    }

    const familyWithRam = resolveHardware({ gpu: { name: "NVIDIA Jetson AGX Orin" }, ramGb: 32 });
    expect(familyWithRam.ok).toBe(true);
    if (familyWithRam.ok) {
      expect(familyWithRam.value.hw.totalUsableRAM).toBe(32);
      expect(familyWithRam.value.hw.memoryBandwidth).toBe(204.8);
    }

    const familyWithoutRam = resolveHardware({ gpu: { name: "NVIDIA Jetson AGX Orin" } });
    expect(familyWithoutRam).toEqual({ ok: false, error: "missing_ram_or_vram" });
  });

  it("keeps a placeholder option in populateSelect when RAM capacity is unknown", () => {
    const options: Array<{ value: string; textContent: string; disabled?: boolean }> = [];
    let currentValue = "";
    const fakeSelect = {
      dataset: {} as Record<string, string>,
      style: { width: "" },
      get innerHTML() {
        return "";
      },
      set innerHTML(_v: string) {
        options.length = 0;
      },
      appendChild(opt: { value: string; textContent: string; disabled?: boolean }) {
        options.push(opt);
      },
      get options() {
        return options;
      },
      get selectedIndex() {
        return options.findIndex((o) => o.value === currentValue);
      },
      get value() {
        return currentValue;
      },
      set value(v: string) {
        currentValue = options.some((o) => o.value === v) ? v : "";
      },
    };
    vi.stubGlobal("document", {
      body: { appendChild: () => {} },
      createElement: () => ({
        value: "",
        textContent: "",
        disabled: false,
        isConnected: true,
        offsetWidth: 12,
        style: { cssText: "", font: "" },
      }),
    });
    vi.stubGlobal("getComputedStyle", () => ({ font: "12px monospace" }));

    try {
      populateSelect(fakeSelect as unknown as HTMLSelectElement, [32, 64], null, undefined, (v) => `${v} GB`);
      expect(fakeSelect.selectedIndex).toBe(0);
      expect(options[0]).toMatchObject({ value: "", textContent: "—", disabled: true });
      expect(fakeSelect.dataset.prevValue).toBe("");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});


describe("Jetson AGX Orin browser detection", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["NVIDIA Jetson AGX Orin 32GB", null, 32, 1792],
    ["NVIDIA Jetson AGX Orin 64GB", null, 64, 2048],
    ["NVIDIA Jetson AGX Orin Industrial", null, 64, 2048],
    ["NVIDIA Jetson AGX Orin", null, null, null],
    ["NVIDIA Tegra", "NVIDIA Jetson AGX Orin 64GB", 64, 2048],
  ])("detects WebGL %s / WebGPU %s", async (renderer, webgpuName, ram, cores) => {
    const requestDevice = vi.fn(() => { throw new Error("Unexpected GPU benchmark"); });
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (X11; Linux aarch64)",
      deviceMemory: 8,
      hardwareConcurrency: 12,
      ...(webgpuName ? {
        gpu: { requestAdapter: async () => ({ info: { description: webgpuName }, requestDevice }) },
      } : {}),
    });
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({
        getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }),
        getParameter: (parameter: number) => parameter === 1 ? renderer : "NVIDIA",
      }) }),
    });
    const hw = await detectHardware({ cpuBenchmark: "auto" });
    expect(hw.cpuBenchmark).toBeNull();
    expect(hw.platform).toBe("Linux");
    expect(hw.ramGB).toBe(ram);
    expect(hw.totalUsableRAM).toBe(ram);
    expect(hw.gpuCores).toBe(cores);
    expect(hw.memoryBandwidth).toBe(204.8);
    expect(hw.isUnifiedMemory).toBe(true);
    expect(hw.isSbc).toBe(true);
    expect(hw.estimatedVRAM).toBeNull();
    expect(hw.systemRAM).toBeNull();
    expect(hw.deviceMemoryRaw).toBe(8);
    expect(evaluateModel(4, hw)).toBe(ram ? "can-run" : "unknown");
    expect(requestDevice).not.toHaveBeenCalled();
  });
});

describe("Sanitized GPU renderer (Firefox privacy masking)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    "Radeon HD 3200 Graphics, or similar",
    "Generic Renderer",
  ])("recognizes %s as a masked name", (renderer) => {
    expect(isSanitizedRenderer(renderer)).toBe(true);
  });

  it("does not treat real renderer names as masked", () => {
    expect(isSanitizedRenderer("AMD Radeon Graphics (radeonsi renoir ACO)")).toBe(false);
    expect(isSanitizedRenderer(null)).toBe(false);
    expect(isSanitizedRenderer("")).toBe(false);
  });

  it("only applies fallbacks to conservative integrated placeholders", () => {
    expect(getSanitizedGpuFallback("Radeon HD 3200 Graphics, or similar", "AMD"))
      .toMatchObject({ unified: true, bandwidth: 55, ramGB: 16 });
    expect(getSanitizedGpuFallback("Intel(R) HD Graphics, or similar", "Intel"))
      .toMatchObject({ unified: true, bandwidth: 50, ramGB: 16 });
    expect(getSanitizedGpuFallback("Intel(R) Arc(TM) A750 Graphics, or similar", "Intel"))
      .toBeNull();
    expect(getSanitizedGpuFallback("GeForce GTX 980, or similar", "NVIDIA Corporation"))
      .toBeNull();
    expect(getSanitizedGpuFallback("Generic Renderer", null)).toBeNull();
  });

  it("falls back to a conservative integrated profile for AMD placeholders", async () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:158.0) Gecko/20100101 Firefox/158.0",
      hardwareConcurrency: 16,
    });
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({
        getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }),
        getParameter: (parameter: number) => parameter === 1
          ? "Radeon HD 3200 Graphics, or similar"
          : "AMD",
      }) }),
    });

    const hw = await detectHardware({ cpuBenchmark: "auto" });

    expect(hw.platform).toBe("Linux");
    expect(hw.gpuSanitized).toBe(true);
    expect(hw.gpuEstimated).toBe(true);
    expect(hw.gpuRenderer).toBeNull();
    expect(hw.gpuVendor).toBe("AMD");
    expect(hw.isUnifiedMemory).toBe(true);
    expect(hw.estimatedVRAM).toBeNull();
    expect(hw.memoryBandwidth).toBe(55);
    expect(hw.ramGB).toBe(16);
    expect(hw.totalUsableRAM).toBe(16);
    expect(hw.systemRAM).toBeNull();
    expect(getDisplayName(hw)).toBe("Unknown GPU");
    expect(evaluateModel(4, hw)).toBe("can-run");
  });

  it("falls back to a conservative integrated profile for Intel placeholders", async () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:158.0) Gecko/20100101 Firefox/158.0",
      hardwareConcurrency: 8,
    });
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({
        getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }),
        getParameter: (parameter: number) => parameter === 1
          ? "Intel(R) HD Graphics, or similar"
          : "Intel",
      }) }),
    });

    const hw = await detectHardware({ cpuBenchmark: "auto" });

    expect(hw.gpuSanitized).toBe(true);
    expect(hw.gpuEstimated).toBe(true);
    expect(hw.isUnifiedMemory).toBe(true);
    expect(hw.memoryBandwidth).toBe(50);
    expect(hw.ramGB).toBe(16);
    expect(evaluateModel(4, hw)).toBe("can-run");
  });

  it("does not guess specs for discrete NVIDIA placeholders", async () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:158.0) Gecko/20100101 Firefox/158.0",
      hardwareConcurrency: 16,
    });
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({
        getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }),
        getParameter: (parameter: number) => parameter === 1
          ? "GeForce GTX 980, or similar"
          : "NVIDIA Corporation",
      }) }),
    });

    const hw = await detectHardware({ cpuBenchmark: "auto" });

    expect(hw.gpuSanitized).toBe(true);
    expect(hw.gpuEstimated).toBe(false);
    expect(hw.gpuRenderer).toBeNull();
    expect(hw.memoryBandwidth).toBeNull();
    expect(hw.ramGB).toBeNull();
    expect(getDisplayName(hw)).toBe("Unknown GPU");
    expect(evaluateModel(4, hw)).toBe("unknown");
  });

  it("keeps generic placeholders unknown", async () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:158.0) Gecko/20100101 Firefox/158.0",
      hardwareConcurrency: 16,
    });
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({
        getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }),
        getParameter: (parameter: number) => parameter === 1 ? "Generic Renderer" : "Other",
      }) }),
    });

    const hw = await detectHardware({ cpuBenchmark: "auto" });

    expect(hw.gpuSanitized).toBe(true);
    expect(hw.gpuEstimated).toBe(false);
    expect(hw.gpuRenderer).toBeNull();
    expect(hw.estimatedVRAM).toBeNull();
    expect(hw.memoryBandwidth).toBeNull();
    expect(hw.ramGB).toBeNull();
    expect(getDisplayName(hw)).toBe("Unknown GPU");
    expect(evaluateModel(4, hw)).toBe("unknown");
  });

  it("identifies the GPU from WebGPU adapter info when the WebGL name is masked", async () => {
    const requestDevice = vi.fn(() => { throw new Error("Unexpected GPU benchmark"); });
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
      hardwareConcurrency: 16,
      gpu: {
        requestAdapter: async () => ({
          info: { description: "AMD Radeon RX 7900 XTX" },
          requestDevice,
        }),
      },
    });
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({
        getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }),
        getParameter: (parameter: number) => parameter === 1
          ? "Radeon HD 3200 Graphics, or similar"
          : "Mozilla",
      }) }),
    });

    const hw = await detectHardware({ cpuBenchmark: "auto" });

    expect(hw.gpuSanitized).toBe(false);
    expect(hw.gpuRenderer).toBe("AMD Radeon RX 7900 XTX");
    expect(hw.estimatedVRAM).toBe(24);
    expect(hw.memoryBandwidth).toBe(960);
    expect(hw.gpuCores).toBe(6144);
    expect(getDisplayName(hw)).toBe("AMD Radeon RX 7900 XTX");
    expect(requestDevice).not.toHaveBeenCalled();
  });

  it("runs both WebGPU benchmarks when each adapter rejects a second requestDevice", async () => {
    const makeDevice = () => {
      const pass = { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} };
      return {
        createShaderModule: () => ({}),
        createBuffer: () => ({ destroy() {} }),
        createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
        createBindGroup: () => ({}),
        createCommandEncoder: () => ({ beginComputePass: () => pass, finish: () => ({}) }),
        queue: { submit() {}, onSubmittedWorkDone: async () => {} },
        destroy() {},
      };
    };
    // Each adapter behaves like the WebGPU spec: consumed after one device.
    const requestAdapter = vi.fn(async () => {
      let consumed = false;
      return {
        info: {},
        requestDevice: async () => {
          if (consumed) throw new Error('adapter is "consumed": it has already been used to create a device');
          consumed = true;
          return makeDevice();
        },
      };
    });
    vi.stubGlobal("GPUBufferUsage", { STORAGE: 128 });
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
      hardwareConcurrency: 8,
      gpu: { requestAdapter },
    });
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({
        getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }),
        getParameter: (parameter: number) => parameter === 1
          ? "Radeon HD 3200 Graphics, or similar"
          : "AMD",
      }) }),
    });

    const hw = await detectHardware({ cpuBenchmark: "auto" });

    expect(hw.gpuEstimated).toBe(true);
    expect(hw.gpuCores).not.toBeNull();
    // The vendor fallback is 55 GB/s; a measured value replaces it.
    expect(hw.memoryBandwidth).not.toBe(55);
    expect(hw.memoryBandwidth).toBeGreaterThan(0);
  });

  it("clears gpuSanitized and gpuEstimated when applying a device override", async () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:158.0) Gecko/20100101 Firefox/158.0",
      hardwareConcurrency: 16,
    });
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({
        getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }),
        getParameter: (parameter: number) => parameter === 1
          ? "Radeon HD 3200 Graphics, or similar"
          : "AMD",
      }) }),
    });

    // Exercise the default CPU benchmark once, separately from GPU-specific cases.
    const detected = await detectHardware();
    expect(detected.cpuBenchmark).toBeGreaterThan(0);
    expect(detected.gpuSanitized).toBe(true);
    expect(detected.gpuEstimated).toBe(true);

    const overrides = getDeviceOverrides("gpu:RTX 4090");
    expect(overrides).not.toBeNull();
    const overridden = applyOverrides(detected, overrides!);

    expect(overridden.gpuSanitized).toBe(false);
    expect(overridden.gpuEstimated).toBe(false);
    expect(getDisplayName(overridden)).toBe("RTX 4090");
  });
});
