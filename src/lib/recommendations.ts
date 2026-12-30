import { evaluateModelComplete, type Grade, type HardwareInfo, type MemoryProfile, type ModelStatus } from "./hardware"
import { matchesUseCategory } from "./use-categories"

export const REC_CAT_KEYS = ["text", "code", "image", "video", "small"] as const
export type RecCat = (typeof REC_CAT_KEYS)[number]

// Curated picks, best first. Only IDs present in the catalog are used.
const EDITORIAL: Record<RecCat, string[]> = {
  text: [
    "qwen3.6-35b-a3b", "qwen3.8-27b", "minimax-m3", "kimi-k3.1-pro", "kimi-k3", "agents-a1", "longcat-2.0",
    "gemma4-26b-a4b-it", "gpt-oss-20b", "gemma4-31b-it", "mistral-small-4-119b", "hy3",
    "glm-4.5-air", "qwen3-32b", "devstral-small-2-24b", "glm-5.4", "glm-5.3", "qwen3-coder-480b",
    "deepseek-r1-14b", "phi-4-14b", "qwen3-14b", "qwen3-8b", "qwen3.5-9b",
    "qwen2.5-coder-7b", "deepseek-r1-32b",
  ],
  code: [],
  image: [
    "qwen-image-2.1", "flux2-dev", "minimax-h3-image", "krea-2-turbo", "ideogram-4.6-dev", "flux3-image-klein",
    "qwen-image-2.1-turbo", "ideogram-4", "qwen-image-2512",
    "hunyuan-image-3-instruct", "z-image-turbo", "ernie-image-turbo", "flux2-klein-9b",
    "glm-image", "longcat-image", "moss-image-sft", "flux2-klein-4b", "hunyuan-image-3",
  ],
  video: [
    "minimax-h3", "ltx-2.5", "ltx-2.3", "wan2.2-t2v-a14b", "hunyuan-video-1.5",
    "wan2.2-ti2v-5b", "wan2.1-t2v-1.3b",
  ],
  small: [
    "gemma4-e2b-it", "ministral-3-3b", "qwen3.5-4b", "spark-x2.6-4b", "qwen3.5-2b", "smollm3-3b",
    "phi-4-mini-reasoning", "lfm3-1.7b", "llama3.2-3b", "gemma3-1b",
    "qwen3.5-0.8b", "llama3.2-1b",
  ],
}

export interface RecModel extends RecRawModel {
  grade: Grade
  status: ModelStatus
  score: number
  toks: number
}

export interface RecRawModel {
  id: string
  name: string
  uses: string[]
  params: number
  activeParams: number
  memoryProfile: MemoryProfile
  provider: string
  release: string
  downloads: number
  featured: boolean
  quality: number
  vramGB: number
  quant: string
  aaLabel: string
  aaVersion?: string
}

function collectRecModels(models: RecRawModel[], hardware: HardwareInfo): RecModel[] {
  return models.map((model) => {
    const { status, toksPerSec, score, grade } = evaluateModelComplete(
      model.vramGB,
      hardware,
      model.params,
      {
        activeParamsBillions: model.activeParams,
        memoryProfile: model.memoryProfile,
      },
    )
    return { ...model, grade, status, score, toks: toksPerSec ?? 0 }
  })
}

function monthsSince(release: string): number {
  if (!release) return 48
  const [y, m] = release.split("-").map(Number)
  if (!y) return 48
  const now = new Date()
  return (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - (m || 1))
}

function qualityScore(m: RecModel, cat: RecCat): number {
  const idx = EDITORIAL[cat].indexOf(m.id)
  const editorial = idx === -1 ? 0 : Math.max(6, 30 - idx * 3)
  const pop = Math.max(0, Math.min(10, (Math.log10(m.downloads + 1) - 3) * 3))
  const feat = m.featured ? 8 : 0
  // Keep the existing modality-specific ranking for image and video generation.
  if (cat !== "image" && cat !== "video") return m.quality + (editorial + pop + feat) * 0.15
  const params = Math.min(20, Math.log2(m.params + 1) * 3.2)
  const recency = Math.max(0, 15 - monthsSince(m.release) * 0.4)
  return editorial + params + recency + pop + feat
}

function recScore(
  m: RecModel,
  cat: RecCat,
  usage: Record<string, number>,
): number {
  const fitFactor = m.status === "can-run" ? 1 : 0.6
  const speedFactor =
    m.toks >= 30 ? 1 : m.toks >= 15 ? 0.9 : m.toks >= 8 ? 0.78 : m.toks >= 4 ? 0.6 : 0.45
  const reusePenalty = (usage[m.id] || 0) * 10
  return qualityScore(m, cat) * fitFactor * speedFactor + m.score * 0.15 - reusePenalty
}

export type Recommendations = Record<RecCat, RecModel[]>

// Both the prerendered device page and the editable hardware panel must rank
// the same models, in the same order. Prefer variety across successive groups.
export function getRecommendations(models: RecRawModel[], hardware: HardwareInfo): Recommendations {
  const cards = collectRecModels(models, hardware)
  const usage: Record<string, number> = {}
  const groups: Recommendations = { text: [], code: [], image: [], video: [], small: [] }

  for (const key of REC_CAT_KEYS) {
    const pool = cards.filter((m) => {
      if (m.status !== "can-run" && m.status !== "tight") return false
      return matchesUseCategory(m.uses, m.params, key)
    })
    const picks = pool
      .map((model) => ({ model, rank: recScore(model, key, usage) }))
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 3)
      .map(({ model }) => model)

    groups[key] = picks
    for (const pick of picks) usage[pick.id] = (usage[pick.id] || 0) + 1
  }
  return groups
}
