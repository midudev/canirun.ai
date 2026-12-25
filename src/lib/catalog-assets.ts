import { createHash } from "node:crypto"
import { alternatives, recommendationModels } from "@/data/recommendations"
import { companySymbols } from "./company-logos"
import { vendorSymbols } from "./vendor-logos"

// Prerender once per catalog revision. Links in previously cached HTML never
// point at a different version of the model data or SVG symbols.
function asset(name: string, type: "json" | "svg", body: string) {
  const hash = createHash("sha256").update(body).digest("hex").slice(0, 16)
  const file = `${name}-${hash}.${type}`
  const contentType = type === "svg" ? "image/svg+xml" : "application/json"
  return { file, url: `/catalog/${file}`, contentType, body }
}

function sprite(symbols: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${symbols}</svg>`
}

export const catalogAssets = {
  companies: asset("companies", "svg", sprite(companySymbols())),
  vendors: asset("vendors", "svg", sprite(vendorSymbols())),
  recommendations: asset("recommendations", "json", JSON.stringify(recommendationModels)),
  alternatives: asset("alternatives", "json", JSON.stringify(alternatives)),
}
