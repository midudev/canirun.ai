import { arch as osArch, cpus, totalmem } from "node:os";
import { APPLE_DB, appleChipProfile } from "@canirun/compatibility";
import type { CliHardwareInfo } from "./types";

async function runAsync(command: string, args: string[]): Promise<string> {
  try {
    const proc = Bun.spawn([command, ...args], { stdout: "pipe", stderr: "ignore", timeout: 3000 });
    const output = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    return exitCode === 0 ? output.trim() : "";
  } catch {
    return "";
  }
}

export function parseAppleChip(value: string): string | null {
  const lower = value.toLowerCase();
  const candidates = Object.keys(APPLE_DB).sort((a, b) => b.length - a.length);
  return candidates.find((chip) => lower.includes(chip)) ?? null;
}

export function parseMacGpuProfile(systemProfile: string): {
  name: string | null;
  vendor: string | null;
  cores: number | null;
  vramGB: number | null;
} {
  const name = systemProfile.match(/Chipset Model:\s*(.+)/i)?.[1]?.trim() ?? null;
  const vendorRaw = systemProfile.match(/Vendor:\s*(.+)/i)?.[1]?.trim() ?? null;
  const coresRaw = systemProfile.match(/Total Number of Cores:\s*(\d+)/i)?.[1];
  const vramMatch = systemProfile.match(/VRAM(?: \([^)]+\))?:\s*([\d.]+)\s*(MB|GB)/i);
  let vramGB: number | null = null;
  if (vramMatch?.[1] && vramMatch[2]) {
    const amount = Number.parseFloat(vramMatch[1]);
    vramGB = Math.round((vramMatch[2].toUpperCase() === "MB" ? amount / 1024 : amount) * 10) / 10;
  }
  const vendor = vendorRaw?.replace(/\s*\(0x[0-9a-f]+\)\s*/i, "").trim()
    ?? (name?.match(/^(Apple|Intel|AMD|NVIDIA)/i)?.[1] ?? null);
  return {
    name,
    vendor,
    cores: coresRaw ? Number.parseInt(coresRaw, 10) : null,
    vramGB,
  };
}

export function parseAppleGpuRegistry(registry: string) {
  const name = registry.match(/"model"\s*=\s*"(Apple [^"]+)"/)?.[1];
  const cores = Number(registry.match(/"gpu-core-count"\s*=\s*(\d+)/)?.[1]);
  return name && cores > 0 ? { name, cores, vendor: "Apple", vramGB: null } : null;
}

export function appleMemoryBandwidth(chip: string | null, cpuCores: number | null, gpuCores: number | null) {
  return chip ? appleChipProfile(chip, { cpuCores, gpuCores })?.bw ?? null : null;
}

export async function detectMacHardware(options: { rankingOnly?: boolean } = {}): Promise<CliHardwareInfo> {
  const cpuList = cpus();
  const cpuBrand = cpuList[0]?.model?.trim() || await runAsync("sysctl", ["-n", "machdep.cpu.brand_string"]) || null;
  const chip = parseAppleChip(cpuBrand ?? "");
  const isAppleSilicon = osArch() === "arm64" || chip !== null;
  // Ranking on Apple silicon needs the chip's bandwidth and unified memory.
  // Only detailed diagnostics need IOKit's per-device GPU core count.
  const integrated = options.rankingOnly && chip && cpuBrand
    ? { name: cpuBrand, vendor: "Apple", cores: null, vramGB: null } : null;
  const registry = integrated ?? (isAppleSilicon
    ? parseAppleGpuRegistry(await runAsync("ioreg", ["-r", "-c", "AGXAccelerator", "-d", "1"]))
    : null);
  const gpu = registry ?? parseMacGpuProfile(await runAsync("system_profiler", ["SPDisplaysDataType"]));
  const totalRamGB = Math.round(totalmem() / (1024 ** 3) * 10) / 10;
  const cpuCores = cpuList.length || null;

  const appleDeviceName = chip ? `Apple ${chip.toUpperCase()}` : "Apple Silicon";
  const gpuName = gpu.name ?? (isAppleSilicon ? appleDeviceName : null);
  const gpuVendor = gpu.vendor ?? (isAppleSilicon ? "Apple" : null);
  const bandwidth = appleMemoryBandwidth(chip, cpuCores, gpu.cores);

  return {
    gpuRenderer: gpuName,
    gpuVendor,
    gpuCores: gpu.cores,
    ramGB: totalRamGB,
    estimatedVRAM: isAppleSilicon ? null : gpu.vramGB,
    memoryBandwidth: bandwidth,
    systemRAM: totalRamGB,
    deviceMemoryRaw: gpu.vramGB ? gpu.vramGB * 1024 ** 3 : null,
    webgpu: false,
    webgpuDevice: null,
    webgpuArch: chip,
    isAppleSilicon,
    totalUsableRAM: totalRamGB,
    platform: "macOS",
    cpuBenchmark: cpuCores ? cpuCores * (isAppleSilicon ? 10 : 8) : null,
    isMobile: false,
    deviceName: gpuName ?? cpuBrand ?? "Unknown Mac",
    isWsl: false,
    cpuName: cpuBrand,
    cpuCores,
    computeBackend: gpuName ? "metal" : "cpu",
  };
}
