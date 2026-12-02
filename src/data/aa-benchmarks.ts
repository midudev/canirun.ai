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
  /** Normalized 0-100 score within its modality for cross-modality sorting. */
  normalizedScore: number;
  /** Backward-compatible alias for `score`. */
  intelligence: number;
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
  return AA_BENCHMARKS.models[id];
}

export function formatBenchmarkScore(entry: Pick<AaBenchmarkEntry, "score" | "badge">): string {
  if (entry.badge === "Elo") {
    return String(Math.round(entry.score));
  }
  return Number.isInteger(entry.score) ? String(entry.score) : entry.score.toFixed(1);
}
