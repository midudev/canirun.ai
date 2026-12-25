import { evaluateModelComplete, type HardwareInfo, type MemoryProfile } from "./hardware"

export const BASE_CONTEXT = 4096

export function contextOptions(limit: number) {
  const values = [BASE_CONTEXT, 8192, 16384, 32768, 65536, 131072, 262144, 524288]
  return [...values.filter(value => value < limit), limit]
}

export function contextLabel(tokens: number) {
  if (tokens === 1048576) return "1M"
  return tokens % 1024 === 0 ? `${tokens / 1024}K` : tokens.toLocaleString("en-US")
}

export function extraCacheGB(bytesPerToken: number, tokens: number) {
  return Math.max(0, tokens - BASE_CONTEXT) * bytesPerToken / 1024 ** 3
}

export function extraCacheLabel(cacheGB: number) {
  if (!cacheGB) return "Baseline"
  return cacheGB < 0.1 ? `+${Math.round(cacheGB * 1024)} MB` : `+${cacheGB.toFixed(2)} GB`
}

export interface SimulationModel {
  id: string
  family: string
  uses: string[]
  params: number
  activeParams: number
  memoryProfile: MemoryProfile
  context: number
  cacheBytes: number
}

export interface Alternative extends SimulationModel {
  name: string
  quant: string
  vramGB: number
}

export function simulate(model: SimulationModel, vramGB: number, tokens: number, hw: HardwareInfo) {
  const cacheGB = extraCacheGB(model.cacheBytes, tokens)
  const totalGB = vramGB + cacheGB
  const result = evaluateModelComplete(totalGB, hw, model.params, {
    activeParamsBillions: model.activeParams,
    memoryProfile: model.memoryProfile,
    cacheGB,
  })
  return { ...result, cacheGB, totalGB }
}

// Only suggest runnable models for the same task at the requested context.
// Prefer available headroom, similar capabilities and a familiar family.
export function findAlternative(
  model: SimulationModel, candidates: Alternative[], tokens: number, hw: HardwareInfo,
) {
  let best: { model: Alternative; result: ReturnType<typeof simulate>; rank: number } | null = null
  for (const candidate of candidates) {
    if (model.id === candidate.id || candidate.memoryProfile !== model.memoryProfile) continue
    if (candidate.context < tokens || !candidate.uses.includes(model.uses[0])) continue
    const result = simulate(candidate, candidate.vramGB, tokens, hw)
    if (result.status !== "can-run" && result.status !== "tight") continue
    const overlap = model.uses.filter(use => candidate.uses.includes(use)).length / model.uses.length
    const similarity = Math.min(candidate.params, model.params) / Math.max(candidate.params, model.params)
    const rank = (result.status === "can-run" ? 100 : 0) + overlap * 40 + similarity * 20
      + (candidate.family === model.family ? 20 : 0) + result.score / 5
    if (!best || rank > best.rank) best = { model: candidate, result, rank }
  }
  return best
}
