import { describe, expect, it } from "bun:test"
import { getDeviceListings } from "../src/lib/devices"
import { getDevicePreview } from "../src/lib/device-preview"
import { catalogHardware, evaluateModelComplete, getDeviceOverrides } from "../src/lib/hardware"
import { hardwareFromLink, hardwareParams, modelHref, readHardwareParams, writeHardwareParams } from "../src/lib/hardware-url"

describe("shareable setups", () => {
  it("round-trips the catalog, including illustrative memory on phones", () => {
    for (const device of getDeviceListings()) {
      const { hardware } = getDevicePreview(device)
      const params = hardwareParams(hardware, device.key)
      const restored = readHardwareParams(params)
      expect(restored?.device, device.name).toBe(device.key)
      expect(hardwareFromLink(restored!, params)).toEqual(hardware)
    }
  })

  it("keeps per-card memory, system memory, bandwidth, count and model settings", () => {
    const hw = catalogHardware({
      ...getDeviceOverrides("gpu:RTX 4090"), ramGB: 8, estimatedVRAM: 8,
      memoryBandwidth: 345.5, systemRAM: 64, gpuCount: 2,
    })
    const profile = hardwareParams(hw, "gpu:RTX 4090")
    const url = new URL(modelHref("qwen3-8b", profile, "Q8_0", 32768), "https://canirun.ai")
    expect(url.searchParams.get("quant")).toBe("Q8_0")
    expect(url.searchParams.get("ctx")).toBe("32768")
    const restored = hardwareFromLink(readHardwareParams(url.searchParams)!, url.searchParams)
    expect(evaluateModelComplete(10, restored, 18)).toEqual(evaluateModelComplete(10, hw, 18))
    expect(restored).toMatchObject({ deviceName: "RTX 4090", gpuCount: 2, systemRAM: 64, estimatedVRAM: 8, memoryBandwidth: 345.5 })
    const filters = new URLSearchParams("q=llama&mem=123")
    writeHardwareParams(filters, profile)
    writeHardwareParams(filters, new URLSearchParams())
    expect(filters.toString()).toBe("q=llama")
  })

  it("ignores bogus hardware, implausible dimensions and edits targeting a different device", () => {
    expect(readHardwareParams(new URLSearchParams("device=unknown&mem=12"))).toBeNull()
    expect(readHardwareParams(new URLSearchParams("device=custom"))).toBeNull()
    const bad = new URLSearchParams("device=rtx-4090&mem=-1&ram=Infinity&bw=30000&gpus=999")
    expect(readHardwareParams(bad)).toEqual(getDeviceOverrides("gpu:RTX 4090"))
    expect(readHardwareParams(bad, "apple:m1")).toBeNull()
    const mac = readHardwareParams(new URLSearchParams("device=m1&mem=32&gpus=4&ram=128"))!
    expect(mac.gpuCount).toBeUndefined()
    expect(mac.systemRAM).toBeUndefined()
    expect(mac.ramGB).toBe(32)
  })

  it("does not publish raw renderer details when sharing a custom device", () => {
    const hw = catalogHardware({ isMobile: true, ramGB: 8, memoryBandwidth: 88 })
    hw.gpuRenderer = "Private GPU renderer"
    hw.platform = "iOS"
    const params = hardwareParams(hw)
    expect(params.toString()).not.toContain("Private")
    const restored = hardwareFromLink(readHardwareParams(params)!, params)
    expect(evaluateModelComplete(4.2, restored, 7)).toEqual(evaluateModelComplete(4.2, hw, 7))
  })
})
