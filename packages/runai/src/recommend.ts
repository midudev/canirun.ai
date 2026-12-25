import { readdirSync } from "node:fs";
import {
  getActiveParamsBillions,
  getLineageCurrent,
  getRunaiSource,
  models,
  type AIModel,
} from "@canirun/models";
import { evaluateModel, evaluateModelComplete } from "@canirun/compatibility";
import type { RecommendedModel, CliHardwareInfo } from "./types";
import { RUNAI_MODEL_DIR } from "./config";

export interface CatalogFilters {
  task?: string;
  sort?: "best" | "speed" | "size";
  maxSize?: number;
  fit?: boolean;
}

function getInstalledFileSet(): Set<string> {
  try {
    const entries = readdirSync(RUNAI_MODEL_DIR, { withFileTypes: true });
    return new Set(entries.filter(entry => entry.isFile()).map(entry => entry.name.toLowerCase()));
  } catch {
    return new Set();
  }
}

const catalogModels: AIModel[] = models.filter((model) => model.quants.length > 0);
type CatalogModel = AIModel;

function parseReleaseDate(value: string | null): number | null {
  if (!value) return null;
  const parsed = Date.parse(`${value}-01`);
  return Number.isFinite(parsed) ? parsed : null;
}

const releaseTimeline = catalogModels
  .map((model) => parseReleaseDate(model.releaseDate))
  .filter((value): value is number => value !== null);
const minReleaseTs = releaseTimeline.length ? Math.min(...releaseTimeline) : 0;
const maxReleaseTs = releaseTimeline.length ? Math.max(...releaseTimeline) : 1;

function recencyScore(ts: number | null): number {
  if (ts === null || maxReleaseTs <= minReleaseTs) return 0;
  const normalized = (ts - minReleaseTs) / (maxReleaseTs - minReleaseTs);
  return normalized * 20;
}

function memorySweetSpotScore(memPct: number | null): number {
  if (memPct === null) return 0;
  const distance = Math.abs(memPct - 65);
  return Math.max(0, 20 - distance * 0.5);
}

function paramsQualityScore(paramsBillions: number): number {
  return Math.min(56, Math.log2(paramsBillions + 1) * 10);
}

function statusPreference(status: RecommendedModel["status"]): number {
  if (status === "can-run") return 12;
  if (status === "tight") return 4;
  if (status === "can-run-slow") return -16;
  return -30;
}

function speedPenalty(toksPerSec: number | null): number {
  if (toksPerSec === null) return 0;
  if (toksPerSec >= 16) return 0;
  return -Math.min(25, (16 - toksPerSec) * 2.2);
}

function modelCapabilityBonus(model: CatalogModel): number {
  let bonus = 0;
  if (model.tools) bonus += 2;
  if (model.thinking) bonus += 2;
  if (model.featured) bonus += 1.5;
  return bonus;
}

export function inferenceParamsBillions(model: CatalogModel): number {
  return getActiveParamsBillions(model);
}

function computeRankingScore(
  entry: CatalogEntry,
  quantBits: number,
  evalScore: number,
  status: RecommendedModel["status"],
  toksPerSec: number | null,
  memPct: number | null,
): number {
  const score =
    evalScore * 0.45
    + entry.quality
    + entry.sizeBonus
    + entry.recency
    + memorySweetSpotScore(memPct)
    + statusPreference(status)
    + entry.capability
    + (quantBits * 1.1)
    + speedPenalty(toksPerSec);
  return Math.round(score);
}

function compareRecommendations(a: RecommendedModel, b: RecommendedModel, sort?: CatalogFilters["sort"]): number {
  if (sort === "size" && a.diskNeededGB !== b.diskNeededGB) return a.diskNeededGB - b.diskNeededGB;
  if (sort === "speed" && a.expectedTokensPerSec !== b.expectedTokensPerSec) {
    return (b.expectedTokensPerSec ?? -1) - (a.expectedTokensPerSec ?? -1);
  }
  if (b.score !== a.score) return b.score - a.score;
  if (b.paramsBillions !== a.paramsBillions) return b.paramsBillions - a.paramsBillions;
  if (a.memoryNeededGB !== b.memoryNeededGB) return b.memoryNeededGB - a.memoryNeededGB;
  return a.name.localeCompare(b.name);
}

function pickBestQuant(
  entry: CatalogEntry,
  hw: CliHardwareInfo,
  installed: Set<string>,
  filters: CatalogFilters,
  includeUnfit = false,
): RecommendedModel | null {
  const { model, quants, evaluation } = entry;
  if (filters.task && !model.useCase.includes(filters.task)) return null;
  let best: { quant: typeof quants[number]; result: ReturnType<typeof evaluateModelComplete>; score: number } | undefined;
  let fallback: typeof quants[number] | undefined;
  for (const quant of quants) {
    if (filters.maxSize !== undefined && (entry.downloadGiB ?? quant.diskGB) > filters.maxSize) continue;
    const status = evaluateModel(quant.vramGB, hw);
    if (filters.fit && status !== "can-run") continue;
    if (status === "cannot-run" || status === "unknown") {
      if (includeUnfit && (!fallback || quant.vramGB < fallback.vramGB)) fallback = quant;
      continue;
    }
    const result = evaluateModelComplete(quant.vramGB, hw, model.paramsBillions, evaluation);
    const score = computeRankingScore(entry, quant.bits, result.score, result.status, result.toksPerSec, result.memPct);
    if (!best || score > best.score) best = { quant, result, score };
  }
  const quant = best?.quant ?? fallback;
  if (!quant) return null;
  const result = best?.result ?? evaluateModelComplete(quant.vramGB, hw, model.paramsBillions, evaluation);
  return {
    id: model.id, name: model.name, provider: model.provider,
    ollamaId: model.ollamaId, sourceUrl: model.url, ggufRepo: entry.source?.kind === "huggingface" ? entry.source.repo : undefined,
    quant: quant.name,
    score: best?.score ?? computeRankingScore(entry, quant.bits, result.score, result.status, result.toksPerSec, result.memPct),
    grade: result.grade, status: result.status, expectedTokensPerSec: result.toksPerSec,
    memoryNeededGB: quant.vramGB, diskNeededGB: quant.diskGB,
    paramsBillions: model.paramsBillions, activeParamsBillions: evaluation.activeParamsBillions,
    downloaded: installed.has(entry.filename),
  };
}

function isGenerationOnly(model: CatalogModel): boolean {
  const uses = model.useCase ?? [];
  return uses.length > 0 && uses.every((use) => use === "image" || use === "video");
}

export function recommendTopModels(hw: CliHardwareInfo, limit = 3, filters: CatalogFilters = {}): RecommendedModel[] {
  const candidates: RecommendedModel[] = [];
  const installed = getInstalledFileSet();
  for (const entry of currentCatalog) {
    const best = pickBestQuant(entry, hw, installed, filters);
    if (best) candidates.push(best);
  }
  return candidates.sort((a, b) => compareRecommendations(a, b, filters.sort)).slice(0, limit);
}

export type CatalogMatchKind = "exact" | "alias" | "prefix" | "fuzzy";

export interface CatalogMatch {
  model: RecommendedModel;
  kind: CatalogMatchKind;
  matchScore: number;
}

function compactToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function repoFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/").filter(Boolean);
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}`.toLowerCase() : "";
  } catch {
    return "";
  }
}

function normalizeQuery(name: string): {
  raw: string;
  withoutLatest: string;
  compact: string;
  repo: string | null;
} {
  let raw = name.trim().toLowerCase().replace(/\.gguf$/i, "");
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    try {
      raw = new URL(name.trim()).pathname.replace(/\/+$/, "").replace(/^\/+/, "");
    } catch {
      // keep the original trimmed query
    }
  }
  raw = raw.replace(/^\/+/, "");
  const withoutLatest = raw.endsWith(":latest") ? raw.slice(0, -7) : raw;
  const repo = withoutLatest.includes("/")
    ? withoutLatest.split("/").filter(Boolean).slice(0, 2).join("/")
    : null;
  return { raw, withoutLatest, compact: compactToken(withoutLatest), repo };
}

// The catalog is immutable for the lifetime of the CLI. Keep hardware and disk state dynamic.
const lineages = getLineageCurrent(catalogModels);
const searchIndex = catalogModels.filter(model => !isGenerationOnly(model)).map(model => {
  const id = model.id.toLowerCase();
  const name = model.name.toLowerCase();
  const ollama = model.ollamaId?.toLowerCase() ?? "";
  const ollamaFamily = ollama.split(":")[0] || "";
  const compactId = compactToken(id);
  const compactOllama = compactToken(ollama);
  const compactName = compactToken(name);
  const repo = repoFromUrl(model.url);
  const ggufRepo = model.ggufRepo?.toLowerCase() ?? "";
  const source = getRunaiSource(model);
  let quants: AIModel["quants"];
  const download = source?.kind === "ollama" ? source : source && model.ggufDownload;
  if (download) {
    // Score the actual download, even when the web calculator estimates other precisions.
    const gib = download.bytes / 1024 ** 3;
    const bits = download.quant === "Q8_0" ? 8 : 4;
    quants = [{
      name: download.quant, bits, quality: bits === 8 ? "excellent" : "good",
      diskGB: Math.round(gib * 10) / 10,
      vramGB: Math.ceil((gib * 1.1 + 0.5) * 10) / 10,
    }];
  } else {
    quants = [...model.quants].sort((a, b) => b.bits - a.bits);
  }

  return {
    model, id, name, ollama, ollamaFamily, compactId, compactOllama, compactName, repo, ggufRepo,
    filename: id.endsWith(".gguf") ? id : `${id}.gguf`,
    current: !model.lineage || lineages.get(model.lineage) === model,
    quants, source, downloadGiB: download ? download.bytes / 1024 ** 3 : undefined,
    evaluation: { activeParamsBillions: inferenceParamsBillions(model), memoryProfile: model.memoryProfile },
    quality: paramsQualityScore(model.paramsBillions),
    sizeBonus: Math.min(24, model.paramsBillions * 0.45),
    recency: recencyScore(parseReleaseDate(model.releaseDate)),
    capability: modelCapabilityBonus(model),
    url: model.url.toLowerCase().replace(/\/$/, ""),
    terms: [model.family, model.provider, ...model.useCase].map(term => term.toLowerCase()),
    haystack: [name, model.provider, model.family, id, ollama, ...model.useCase].join(" ").toLowerCase(),
  };
});
type CatalogEntry = typeof searchIndex[number];
const currentCatalog = searchIndex.filter(entry => entry.current && entry.source);
export const catalogTasks = [...new Set(searchIndex.filter(entry => entry.source).flatMap(entry => entry.model.useCase))].sort();

function scoreModelQuery(entry: CatalogEntry, q: ReturnType<typeof normalizeQuery>): {
  kind: CatalogMatchKind;
  score: number;
} | null {
  const { id, name, ollama, ollamaFamily, compactId, compactOllama, compactName, repo, ggufRepo } = entry;
  if (id === q.raw || id === q.withoutLatest || compactId === q.compact) {
    return { kind: "exact", score: 1000 };
  }
  if (ollama && (ollama === q.raw || ollama === q.withoutLatest || compactOllama === q.compact)) {
    return { kind: "exact", score: 990 };
  }
  if (repo && (repo === q.withoutLatest || repo === q.repo)) {
    return { kind: "exact", score: 980 };
  }
  if (ggufRepo && (ggufRepo === q.withoutLatest || ggufRepo === q.repo)) {
    return { kind: "exact", score: 970 };
  }
  if (entry.url === q.raw.replace(/\/$/, "")) {
    return { kind: "exact", score: 960 };
  }
  if (q.raw.endsWith(":latest") && ollamaFamily && ollamaFamily === q.withoutLatest) {
    return { kind: "alias", score: 940 };
  }

  if (
    id.startsWith(q.withoutLatest)
    || compactId.startsWith(q.compact)
    || (ollama && (ollama.startsWith(q.withoutLatest) || compactOllama.startsWith(q.compact)))
  ) {
    const extra = Math.max(0, compactId.length - q.compact.length);
    return { kind: "prefix", score: 800 - extra };
  }

  if (
    name.includes(q.withoutLatest)
    || compactName.includes(q.compact)
    || id.includes(q.withoutLatest)
    || compactId.includes(q.compact)
    || compactOllama.includes(q.compact)
  ) {
    return { kind: "fuzzy", score: 400 };
  }

  if (entry.terms.includes(q.withoutLatest)) return { kind: "fuzzy", score: 220 };
  if (entry.haystack.includes(q.withoutLatest)) {
    return { kind: "fuzzy", score: 160 };
  }

  return null;
}

export function findCatalogMatches(
  query: string,
  hw: CliHardwareInfo,
  limit = 12,
  includeUnlistedExact = false,
  filters: CatalogFilters = {},
): CatalogMatch[] {
  const scored: CatalogMatch[] = [];
  const q = normalizeQuery(query);
  if (!q.withoutLatest && !q.compact) return [];
  const installed = getInstalledFileSet();
  for (const entry of searchIndex) {
    const match = scoreModelQuery(entry, q);
    if (!match) continue;
    if (
      (match.kind === "prefix" || match.kind === "fuzzy")
      && !entry.current
    ) {
      continue;
    }
    const includeUnfit = match.kind === "exact" || match.kind === "alias";
    if (!entry.source && !(includeUnlistedExact && includeUnfit)) continue;
    const recommended = pickBestQuant(entry, hw, installed, filters, includeUnfit);
    if (!recommended) continue;
    scored.push({ model: recommended, kind: match.kind, matchScore: match.score });
  }
  scored.sort((a, b) => {
    if (filters.sort && filters.sort !== "best" && a.matchScore < 900 && b.matchScore < 900) {
      return compareRecommendations(a.model, b.model, filters.sort);
    }
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    return compareRecommendations(a.model, b.model);
  });
  return scored.slice(0, limit);
}

export function searchCatalog(query: string, hw: CliHardwareInfo, limit = 25, filters: CatalogFilters = {}): RecommendedModel[] {
  const q = query.toLowerCase().trim();
  if (!q) return recommendTopModels(hw, limit, filters);
  return findCatalogMatches(query, hw, limit, false, filters).map((item) => item.model);
}

export function findModelByName(name: string, hw: CliHardwareInfo): RecommendedModel | null {
  // An explicit ID may still resolve a newly published GGUF on the Hub.
  const matches = findCatalogMatches(name, hw, 40, true);
  const exact = matches.filter((item) => item.kind === "exact" || item.kind === "alias");
  if (exact.length === 1) return exact[0]!.model;
  if (exact.length > 1) return exact[0]!.model;

  const prefixes = matches.filter((item) => item.kind === "prefix");
  if (prefixes.length === 1) return prefixes[0]!.model;

  return null;
}

export function getCatalogSize(): number {
  return catalogModels.length;
}
