import type { AIModel } from "./index.js";
import ollamaLayers from "./runai-ollama.json";

// Only pins from the official Ollama library. A tag alone may be cloud-only,
// point to a different format, or change to a different quantization.
type Layer = { quant: string; bytes: number; sha256: string };
const layers: Readonly<Record<string, Layer>> = ollamaLayers;

export function getRunaiSource(model: AIModel) {
  if (model.memoryProfile === "diffusion" || !model.useCase.some(use => ["chat", "code", "reasoning"].includes(use))) return null;
  const owner = /^https:\/\/huggingface\.co\/([\w.-]+)\//i.exec(model.url)?.[1];
  if (owner && model.ggufRepo && /^[\w.-]+\/[\w.-]+$/.test(model.ggufRepo)
    && model.ggufRepo.split("/")[0]?.toLowerCase() === owner.toLowerCase()) {
    return { kind: "huggingface", repo: model.ggufRepo } as const;
  }
  const tag = model.ollamaId;
  if (!tag || !Object.hasOwn(layers, tag)) return null;
  const layer = layers[tag]!;
  const name = tag.split(":")[0];
  return {
    kind: "ollama", tag, ...layer,
    url: `https://registry.ollama.ai/v2/library/${name}/blobs/sha256:${layer.sha256}`,
  } as const;
}
