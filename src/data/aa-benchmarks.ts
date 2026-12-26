import { getIntelligenceIndex } from "@canirun/models";
import data from "./aa-benchmarks.json";

export type BenchmarkModality = "text" | "image" | "video" | "decision";

export interface SecondaryBenchmark {
  score: number;
  index: string;
  source: string;
  url: string;
  unit?: string;
}

export interface AaBenchmarkEntry {
  /** Primary reference score for this model's modality (GPQA Diamond %, Image Arena Elo, VBench %, Decision Index). */
  score: number;
  /** No normalization is available for an Intelligence Index-only entry. */
  normalizedScore: number | null;
  modality: BenchmarkModality;
  /** Short badge label shown on cards ("GPQA", "Elo", "VBench", "DI", etc.). */
  badge: string;
  /** Full benchmark name ("GPQA Diamond", "AA Image Arena (T2I)", "VBench", "Jev Decision Index 0.4.1"). */
  benchmarkName: string;
  /** Source / leaderboard name. */
  source: string;
  aaName: string;
  aaUrl: string;
  preliminary?: boolean;
  secondary?: SecondaryBenchmark;
}

export interface ModalityBenchmarkMeta {
  name: string;
  badge: string;
  unit: string;
  source: string;
  url: string;
}

export interface AaBenchmarkCatalog {
  source: string;
  index: string;
  version: string;
  retrievedAt: string;
  sourceUrl: string;
  benchmarks: Record<BenchmarkModality, ModalityBenchmarkMeta>;
  models: Record<string, AaBenchmarkEntry>;
}

export const AA_BENCHMARKS = data as AaBenchmarkCatalog;

export function getAaBenchmark(id: string): AaBenchmarkEntry | undefined {
  const primary = AA_BENCHMARKS.models[id];
  const index = getIntelligenceIndex(id);
  if (!index) return primary;
  const { score, version, url } = index;
  const name = `Artificial Analysis Intelligence Index ${version}`;
  const source = "Artificial Analysis";
  if (primary) {
    return { ...primary, secondary: { score, index: name, source, url } };
  }
  return {
    score, normalizedScore: null, modality: "text", badge: "AA",
    benchmarkName: name, source, aaName: id, aaUrl: url,
  };
}

export function formatBenchmarkScore(entry: Pick<AaBenchmarkEntry, "score" | "badge">): string {
  if (entry.badge === "Elo") {
    return String(Math.round(entry.score));
  }
  return Number.isInteger(entry.score) ? String(entry.score) : entry.score.toFixed(1);
}
