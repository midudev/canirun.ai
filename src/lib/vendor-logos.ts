import { svgToSymbol } from "./svg-sprite"
import type { DeviceVendor } from "@/lib/devices"
import rawAmd from "@/icons/vendors/amd.svg?raw"
import rawApple from "@/icons/vendors/apple.svg?raw"
import rawArm from "@/icons/vendors/arm.svg?raw"
import rawGoogle from "@/icons/companies/google.svg?raw"
import rawIntel from "@/icons/vendors/intel.svg?raw"
import rawNvidia from "@/icons/companies/nvidia.svg?raw"
import rawQualcomm from "@/icons/vendors/qualcomm.svg?raw"
import rawRaspberry from "@/icons/vendors/raspberry.svg?raw"
import rawSamsung from "@/icons/vendors/samsung.svg?raw"
import rawStar from "@/icons/star.svg?raw"

const VENDOR_LOGOS: Record<DeviceVendor, string> = {
  apple: rawApple,
  nvidia: rawNvidia,
  amd: rawAmd,
  intel: rawIntel,
  qualcomm: rawQualcomm,
  arm: rawArm,
  samsung: rawSamsung,
  google: rawGoogle,
  raspberry: rawRaspberry,
}

export function vendorSymbols(keys?: Iterable<DeviceVendor>): string {
  const selected = keys ? [...new Set(keys)] : (Object.keys(VENDOR_LOGOS) as DeviceVendor[])
  const logos = selected.map((key) => svgToSymbol(`vl-${key}`, VENDOR_LOGOS[key])).join("")
  return logos + svgToSymbol("icon-star", rawStar)
}
