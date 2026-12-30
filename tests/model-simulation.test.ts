import { describe, expect, it } from "bun:test"
import { models } from "../src/data/models"
import { alternatives, simulationModel } from "../src/data/recommendations"
import { catalogHardware, getDeviceOverrides, evaluateModelComplete } from "../src/lib/hardware"
import { contextOptions, extraCacheGB, extraCacheLabel, simulate, findAlternative } from "../src/lib/model-simulation"

const gpu = catalogHardware(getDeviceOverrides("gpu:RTX 4090")!)
const byId = (id: string) => simulationModel(models.find(m => m.id === id)!)

describe("context estimates", () => {
  it("respects each model limit, including nonstandard windows", () => {
    for (const { contextLength } of models) {
      const options = contextOptions(contextLength)
      expect(options.at(-1)).toBe(contextLength)
      expect(options.every((v, i) => v <= contextLength && (!i || v > options[i - 1]))).toBe(true)
    }
    expect(contextOptions(4096)).toEqual([4096])
    expect(contextOptions(131072)).toEqual([4096, 8192, 16384, 32768, 65536, 131072])
  })

  it("preserves the base estimate and accounts for FP16 keys and values", () => {
    const llama = byId("llama3.1-8b")
    expect(extraCacheGB(llama.cacheBytes, 4096)).toBe(0)
    expect(extraCacheGB(llama.cacheBytes, 16384)).toBe(1.5)
    expect(simulate(llama, 12, 4096, gpu)).toMatchObject(evaluateModelComplete(12, gpu, 8))
    expect(simulate(llama, 12, 131072, gpu)).toMatchObject({ status: "cannot-run", toksPerSec: null, totalGB: 27.5 })
  })

  it("uses the same cache increases for context choices and the active estimate", () => {
    const model = byId("gpt-oss-20b")
    const label = (tokens: number) => extraCacheLabel(extraCacheGB(model.cacheBytes, tokens))
    expect(label(4096)).toBe("Baseline")
    expect(label(8192)).toBe("+96 MB")
    expect(label(16384)).toBe("+0.28 GB")
    expect(label(model.context)).toBe(extraCacheLabel(simulate(model, 12, model.context, gpu).cacheGB))
  })

  it("counts only growing layers and does not scale KV by the MoE active fraction", () => {
    const qwen = byId("qwen3.6-35b-a3b")
    expect(qwen.cacheBytes).toBe(10 * 2 * 256 * 4)
    const result = simulate(qwen, 18.9, 131072, gpu)
    expect(result.toksPerSec!).toBeLessThan(simulate(qwen, 18.9, 4096, gpu).toksPerSec! / 2)
  })

  it("does not apply text cache or token speed to diffusion", () => {
    const flux = byId("flux2-klein-4b")
    expect(simulate(flux, 8, 32768, gpu)).toMatchObject({ totalGB: 8, toksPerSec: null })
  })

  it("uses only the global layers, including distinct key and value dimensions", () => {
    expect(byId("mimo-v2.6-flash").cacheBytes).toBe(9 * 4 * (192 + 128) * 2)
    expect(byId("inkling-2-mini").cacheBytes).toBe(8 * 8 * 128 * 4)
    expect(byId("intellect-4").cacheBytes).toBe(2 * (21 * (512 + 128) / 4 + 20 * 512 / 128))
  })

  it("does not estimate decode speed or KV cache for single-pass decisions", () => {
    for (const model of models.filter(m => m.useCase.includes("decision"))) {
      const decision = simulationModel(model)
      expect(decision.memoryProfile).toBe("decision")
      expect(simulate(decision, 3, 8192, gpu)).toMatchObject({ totalGB: 3, toksPerSec: null })
    }
  })
})

describe("similar alternatives", () => {
  it("only picks current models that run at the requested context", () => {
    const llama = byId("llama3.3-70b")
    const pick = findAlternative(llama, alternatives, 131072, gpu)!
    expect(pick.model.uses).toContain("chat")
    expect(pick.model.context).toBeGreaterThanOrEqual(131072)
    expect(pick.model.id).not.toBe(llama.id)
    expect(["can-run", "tight"]).toContain(pick.result.status)
    expect(findAlternative(llama, [pick.model], 1048577, gpu)).toBeNull()
    expect(findAlternative(llama, alternatives, 4096, catalogHardware({ ramGB: 0.1 }))).toBeNull()
  })

  it("keeps the generation modality and excludes the original model", () => {
    const video = byId("minimax-h3")
    const result = findAlternative(video, alternatives, 4096, gpu)!
    expect(result.model.uses).toContain("video")
    expect(findAlternative(video, alternatives.filter(m => m.uses.includes("image") || m.id === video.id), 4096, gpu)).toBeNull()
  })
})
