import { deviceKeyToSlug, slugToDeviceKey } from "./device-slugs"
import {
  acceleratorCount, applyOverrides, catalogHardware, getDeviceOverrides, getDisplayName,
  usesUnifiedMemory, GPU_COUNT_OPTIONS, type HardwareInfo, type HardwareOverrides,
} from "./hardware"

const fields = ["device", "mem", "ram", "bw", "gpus"] as const

function numberParam(params: URLSearchParams, name: string, max: number) {
  const raw = params.get(name)
  if (!raw || !/^\d+(?:\.\d+)?$/.test(raw)) return
  const n = Number(raw)
  if (n >= 1 && n <= max) return n
}

// Switching a preview back to Custom must keep the memory type as well as
// the numeric fields, even when the recipient's device is a different kind.
export function customOverrides(hw: HardwareInfo): HardwareOverrides {
  return {
    device: "custom",
    ramGB: hw.ramGB ?? hw.totalUsableRAM ?? undefined,
    estimatedVRAM: hw.estimatedVRAM,
    memoryBandwidth: hw.memoryBandwidth ?? undefined,
    systemRAM: hw.systemRAM ?? undefined,
    gpuCores: hw.gpuCores ?? undefined,
    gpuCount: acceleratorCount(hw),
    isAppleSilicon: hw.isAppleSilicon,
    isMobile: hw.isMobile,
    isUnifiedMemory: Boolean(hw.isUnifiedMemory),
    isSbc: Boolean(hw.isSbc),
  }
}

// A link describes the selected configuration only. Never include a raw WebGL
// renderer, browser identifiers, or a previous visitor's saved preferences.
export function hardwareParams(hw: HardwareInfo, device?: string): URLSearchParams {
  const params = new URLSearchParams()
  const name = getDisplayName(hw).replace(/^Apple /i, "")
  const key = device && device !== "auto" ? device
    : hw.platform === "iOS" ? null : slugToDeviceKey(deviceKeyToSlug(name))
  const defaults = key ? getDeviceOverrides(key) : null
  const custom = hw.isAppleSilicon ? "custom-mac"
    : hw.isMobile ? (hw.platform === "iOS" ? "custom-ios" : "custom-mobile")
    : hw.isUnifiedMemory ? "custom-unified" : hw.estimatedVRAM ? "custom" : "custom-cpu"
  const mem = hw.estimatedVRAM ?? hw.totalUsableRAM ?? hw.ramGB
  if (!defaults && !mem) return params
  params.set("device", key && defaults ? deviceKeyToSlug(key) : custom)
  if (mem && mem !== defaults?.ramGB) params.set("mem", String(mem))
  if (!usesUnifiedMemory(hw) && hw.systemRAM && hw.systemRAM !== defaults?.systemRAM) {
    params.set("ram", String(hw.systemRAM))
  }
  if (hw.memoryBandwidth && hw.memoryBandwidth !== defaults?.memoryBandwidth) {
    params.set("bw", String(hw.memoryBandwidth))
  }
  const count = acceleratorCount(hw)
  if (count > 1) params.set("gpus", String(count))
  return params
}

export function readHardwareParams(params: URLSearchParams, lockedKey?: string): HardwareOverrides | null {
  const slug = params.get("device")
  if (!slug) return null
  const key = slugToDeviceKey(slug)
  if (lockedKey && key !== lockedKey) return null
  const mem = numberParam(params, "mem", 1024)
  const custom = ["custom", "custom-mac", "custom-mobile", "custom-ios", "custom-unified", "custom-cpu"]
  if (!key && (!custom.includes(slug) || !mem)) return null
  const overrides: HardwareOverrides | null = key ? getDeviceOverrides(key) : {
    device: "custom",
    isAppleSilicon: slug === "custom-mac",
    isUnifiedMemory: slug === "custom-unified",
    isMobile: slug === "custom-mobile" || slug === "custom-ios",
    isSbc: false,
    estimatedVRAM: slug === "custom" ? mem : null,
  }
  if (!overrides) return null
  if (mem) {
    overrides.ramGB = mem
    if (overrides.estimatedVRAM) overrides.estimatedVRAM = mem
  }
  const bw = numberParam(params, "bw", 20000)
  if (bw) overrides.memoryBandwidth = bw
  if (overrides.estimatedVRAM || slug === "custom-cpu") {
    const ram = numberParam(params, "ram", 1024)
    if (ram) overrides.systemRAM = ram
    const count = numberParam(params, "gpus", 8)
    if (overrides.estimatedVRAM && count && GPU_COUNT_OPTIONS.includes(count)) overrides.gpuCount = count
  }
  return overrides
}

export function hardwareFromLink(overrides: HardwareOverrides, params: URLSearchParams): HardwareInfo {
  const hw = applyOverrides(catalogHardware(overrides), overrides)
  if (hw.isMobile && params.get("device") === "custom-ios") hw.platform = "iOS"
  return hw
}

export function writeHardwareParams(target: URLSearchParams, profile: URLSearchParams) {
  for (const key of fields) {
    const value = profile.get(key)
    if (value) target.set(key, value)
    else target.delete(key)
  }
}

export function withQuery(path: string, params: URLSearchParams) {
  return params.size ? `${path}?${params}` : path
}

export function modelHref(id: string, profile: URLSearchParams, quant?: string, context?: number) {
  if (!profile.size && !quant && !context) return `/model/${encodeURIComponent(id)}`
  const params = new URLSearchParams(profile)
  if (quant) params.set("quant", quant)
  if (context) params.set("ctx", String(context))
  return withQuery(`/model/${encodeURIComponent(id)}`, params)
}
