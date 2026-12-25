import { getRunaiSource, type AIModel } from "@canirun/models";
import publisherSizes from "./gguf-sizes.json";

const sizes: Readonly<Record<string, Record<string, number>>> = publisherSizes;

// Ranking, download review and installation must all describe the same file.
export function publishedFiles(model: AIModel, source = getRunaiSource(model)) {
  if (!source) return [];
  if (source.kind === "ollama") return [{ quant: source.quant, bytes: source.bytes }];
  if (model.ggufDownload) return [model.ggufDownload];
  return Object.entries(sizes[source.repo] ?? {}).map(([quant, bytes]) => ({ quant, bytes }));
}
