import { getActiveParamsBillions, getMemoryProfile, getLineageCurrent, getIntelligenceIndex, modelQuality, models, publishedQuant, type AIModel } from "./models"
import { getCompanyByProvider } from "./companies"
import { formatBenchmarkScore, getAaBenchmark } from "./aa-benchmarks"
import hfStats from "./hf-stats.json"
import type { RecRawModel } from "@/lib/recommendations"
import type { SimulationModel } from "@/lib/model-simulation"
import { contextProfile } from "./context"

// Keep the full catalog, download counts and benchmark tables on the build side.
const current = getLineageCurrent(models)
const stats: Record<string, { downloads: number }> = hfStats

export function defaultQuantIndex(model: AIModel) {
  return Math.max(0, model.quants.findIndex((q) => q.name === "Q4_K_M"))
}

export function simulationModel(model: AIModel): SimulationModel {
  return {
    id: model.id, family: model.family, uses: model.useCase,
    params: model.paramsBillions, activeParams: getActiveParamsBillions(model),
    memoryProfile: getMemoryProfile(model),
    context: model.contextLength, cacheBytes: contextProfile(model).bytes,
  }
}

export const alternatives = models
  .filter(m => !m.lineage || current.get(m.lineage)?.id === m.id)
  .map(model => {
    const quant = model.quants[defaultQuantIndex(model)]
    return { ...simulationModel(model), name: model.name, quant: quant.name, vramGB: quant.vramGB }
  })

export const companyCounts: Record<string, number> = {}
for (const model of models) {
  const slug = getCompanyByProvider(model.provider)?.slug
  if (slug) companyCounts[slug] = (companyCounts[slug] || 0) + 1
}

export const recommendationModels: RecRawModel[] = models
  .filter((m) => !m.lineage || current.get(m.lineage)?.id === m.id)
  .sort((a, b) => a.paramsBillions - b.paramsBillions)
  .map((m) => {
    const quant = publishedQuant(m) ?? m.quants[defaultQuantIndex(m)]
    const benchmark = getAaBenchmark(m.id)
    const index = getIntelligenceIndex(m.id)
    return {
      id: m.id,
      name: m.name,
      uses: m.useCase,
      params: m.paramsBillions,
      activeParams: getActiveParamsBillions(m),
      memoryProfile: getMemoryProfile(m),
      provider: m.provider,
      release: m.releaseDate ?? "",
      downloads: stats[m.id]?.downloads ?? 0,
      featured: Boolean(m.featured),
      quality: Math.round(modelQuality(m) * 10) / 10,
      vramGB: quant.vramGB,
      quant: quant.name,
      aaLabel: index ? `AA ${index.score}` : benchmark ? `${formatBenchmarkScore(benchmark)} ${benchmark.badge}` : "",
      aaVersion: index?.version,
    }
  })
