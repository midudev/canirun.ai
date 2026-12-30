import type { AIModel, Quantization } from "./index.js";
import ollamaLayers from "./runai-ollama.json";

// Only pins from the official Ollama library. A tag alone may be cloud-only,
// point to a different format, or change to a different quantization.
type Layer = { quant: string; bytes: number; sha256: string };
const layers: Readonly<Record<string, Layer>> = ollamaLayers;

const LLAMA12_MODELS = new Set([
  "inkling-2-mini",
  "muse-glimmer-1.5-30b",
  "qwen4-35b-a3b",
  "minicpm5-15b-a2.5b",
  "minicpm-o-5.5",
]);

// The v1.0 prebuilt engine predates these GGUF architectures or pre-tokenizers.
export function requiresLlama12(id: string) {
  return LLAMA12_MODELS.has(id);
}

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

/** Measured download size, estimated runtime overhead. */
export function measuredQuant(name: string, bytes: number) {
  const gib = bytes / 1024 ** 3;
  const bits = Number(name.match(/\d+/)?.[0] ?? 4);
  return {
    name, bits, quality: bits >= 8 ? "excellent" : bits < 4 ? "low" : "good", bytes,
    diskGB: Math.round(gib * 10) / 10,
    vramGB: Math.ceil((gib * 1.1 + 0.5) * 10) / 10,
  };
}

/** A known publisher or Ollama file takes precedence over a simulated quant. */
export function publishedQuant(model: AIModel): Quantization | undefined {
  const source = getRunaiSource(model);
  const file = model.ggufDownload ?? (source?.kind === "ollama" ? source : undefined);
  if (file) return measuredQuant(file.quant, file.bytes);
}
