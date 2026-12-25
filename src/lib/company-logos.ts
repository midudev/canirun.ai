import { svgToSymbol } from "./svg-sprite"
import rawAi2 from "@/icons/companies/ai2.svg?raw"
import rawDeepSeek from "@/icons/companies/deepseek.svg?raw"
import rawGoogle from "@/icons/companies/google.svg?raw"
import rawHuggingFace from "@/icons/companies/huggingface.svg?raw"
import rawKimi from "@/icons/companies/kimi.svg?raw"
import rawLiquid from "@/icons/companies/liquid.svg?raw"
import rawLongCat from "@/icons/companies/longcat.svg?raw"
import rawMeta from "@/icons/companies/meta.svg?raw"
import rawMiniMax from "@/icons/companies/minimax.svg?raw"
import rawBfl from "@/icons/companies/bfl.svg?raw"
import rawLtx from "@/icons/companies/ltx.svg?raw"
import rawInternScience from "@/icons/companies/internscience.svg?raw"
import rawIbm from "@/icons/companies/ibm.svg?raw"
import rawCohere from "@/icons/companies/cohere.svg?raw"
import rawPrismML from "@/icons/companies/prismml.svg?raw"
import rawMicrosoft from "@/icons/companies/microsoft.svg?raw"
import rawMistral from "@/icons/companies/mistral.svg?raw"
import rawNvidia from "@/icons/companies/nvidia.svg?raw"
import rawOpenAI from "@/icons/companies/openai.svg?raw"
import rawOrnith from "@/icons/companies/ornith.svg?raw"
import rawQwen from "@/icons/companies/qwen.svg?raw"
import rawTencent from "@/icons/companies/tencent.svg?raw"
import rawZai from "@/icons/companies/zai.svg?raw"
import type { CompanyLogoKey } from "@/data/companies"

const COMPANY_LOGOS: Record<CompanyLogoKey, string> = {
  qwen: rawQwen,
  meta: rawMeta,
  google: rawGoogle,
  deepseek: rawDeepSeek,
  huggingface: rawHuggingFace,
  microsoft: rawMicrosoft,
  mistral: rawMistral,
  zai: rawZai,
  nvidia: rawNvidia,
  openai: rawOpenAI,
  liquid: rawLiquid,
  ai2: rawAi2,
  tencent: rawTencent,
  longcat: rawLongCat,
  kimi: rawKimi,
  ornith: rawOrnith,
  minimax: rawMiniMax,
  bfl: rawBfl,
  ltx: rawLtx,
  internscience: rawInternScience,
  ibm: rawIbm,
  cohere: rawCohere,
  prismml: rawPrismML,
}

export function companySymbols(keys?: Iterable<CompanyLogoKey>): string {
  const selected = keys ? [...new Set(keys)] : (Object.keys(COMPANY_LOGOS) as CompanyLogoKey[])
  return selected.map((key) => svgToSymbol(`cl-${key}`, COMPANY_LOGOS[key])).join("")
}
