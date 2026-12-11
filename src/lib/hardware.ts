import { detectHardware, type HardwareInfo, type HardwareOverrides } from "@canirun/compatibility";

export * from "@canirun/compatibility";

// ClientRouter keeps this module alive across pages. Share the in-flight probe
// and its raw result, never a page's overrides or a failed detection.
let detection: Promise<HardwareInfo> | undefined;

export async function getBrowserHardware(): Promise<HardwareInfo> {
  detection ??= detectHardware({ cpuBenchmark: "auto" }).catch((error) => {
    detection = undefined;
    throw error;
  });
  return { ...await detection };
}

// A catalog preview describes a specific device. Probing the visitor's GPU
// would delay it and can leak unrelated specs into partially known devices.
export function catalogHardware(overrides: HardwareOverrides): HardwareInfo {
  return {
    gpuRenderer: null,
    gpuVendor: null,
    gpuCores: overrides.gpuCores ?? null,
    ramGB: overrides.ramGB ?? null,
    estimatedVRAM: overrides.estimatedVRAM ?? null,
    memoryBandwidth: overrides.memoryBandwidth ?? null,
    systemRAM: overrides.systemRAM ?? null,
    deviceMemoryRaw: null,
    webgpu: false,
    webgpuDevice: null,
    webgpuArch: null,
    isAppleSilicon: overrides.isAppleSilicon ?? false,
    isUnifiedMemory: overrides.isUnifiedMemory,
    isSbc: overrides.isSbc,
    gpuCount: overrides.gpuCount,
    totalUsableRAM: overrides.ramGB ?? null,
    platform: null,
    cpuBenchmark: null,
    isMobile: overrides.isMobile ?? false,
    deviceName: null,
  };
}
