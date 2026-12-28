import { readdirSync } from "node:fs";
import {
  getActiveParamsBillions,
  getLineageCurrent,
  getModelEvidence,
  getRunaiSource,
  measuredQuant,
  modelQuality,
  models,
  type AIModel,
  type ModelEvidence,
} from "@canirun/models";
import { evaluateModel, evaluateModelComplete, recommendationScore } from "@canirun/compatibility";
import type { RecommendedModel, CliHardwareInfo } from "./types";
import { RUNAI_MODEL_DIR } from "./config";
import { publishedFiles } from "./published-gguf";
import { runtimeRestriction } from "./model-support";
import type { InstalledModelOption } from "./cli-utils";

export interface CatalogFilters {
  task?: string;
  sort?: "best" | "speed" | "size" | "intelligence" | "newest";
  maxSize?: number;
  fit?: boolean;
  quant?: string;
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

export function inferenceParamsBillions(model: CatalogModel): number {
  return getActiveParamsBillions(model);
}

let versionOrder: Intl.Collator | undefined;

// AA changes the evaluation suite between editions. Sort editions first so
// a higher number from an older test cannot outrank newer evidence.
export function compareEvidence(a: ModelEvidence | undefined, b: ModelEvidence | undefined, sort: "intelligence" | "newest") {
  if (sort === "intelligence") {
    if (a?.intelligenceIndexVersion !== b?.intelligenceIndexVersion) {
      versionOrder ??= new Intl.Collator("en", { numeric: true });
      const version = versionOrder.compare(b?.intelligenceIndexVersion ?? "", a?.intelligenceIndexVersion ?? "");
      if (version) return version;
    }
    const score = (b?.intelligenceIndex ?? -1) - (a?.intelligenceIndex ?? -1);
    if (score) return score;
  }
  return (b?.releaseDate ?? "").localeCompare(a?.releaseDate ?? "");
}

function compareRecommendations(a: RecommendedModel, b: RecommendedModel, sort?: CatalogFilters["sort"]): number {
  if (sort === "intelligence" || sort === "newest") {
    const order = compareEvidence(a, b, sort);
    if (order) return order;
  }
  if (sort === "size" && a.diskNeededGB !== b.diskNeededGB) return a.diskNeededGB - b.diskNeededGB;
  if (sort === "speed" && a.expectedTokensPerSec !== b.expectedTokensPerSec) {
    return (b.expectedTokensPerSec ?? -1) - (a.expectedTokensPerSec ?? -1);
  }
  const fit = Number(b.status === "can-run") - Number(a.status === "can-run");
  if (fit) return fit;
  if (b.score !== a.score) return b.score - a.score;
  if (a.releaseDate !== b.releaseDate) return compareEvidence(a, b, "newest");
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
    if (filters.quant && filters.quant !== quant.name) continue;
    if (filters.maxSize !== undefined && (quant.bytes ?? quant.diskGB * 1024 ** 3) > filters.maxSize * 1024 ** 3) continue;
    const status = evaluateModel(quant.vramGB, hw);
    if (filters.fit && status !== "can-run") continue;
    if (status === "cannot-run" || status === "unknown") {
      if (includeUnfit && (!fallback || quant.vramGB < fallback.vramGB)) fallback = quant;
      continue;
    }
    const result = evaluateModelComplete(quant.vramGB, hw, model.paramsBillions, evaluation);
    const score = recommendationScore(result, entry.quality, quant.bits);
    if (!best || score > best.score || (score === best.score && quant.diskGB < best.quant.diskGB)) {
      best = { quant, result, score };
    }
  }
  const quant = best?.quant ?? fallback;
  if (!quant) return null;
  const result = best?.result ?? evaluateModelComplete(quant.vramGB, hw, model.paramsBillions, evaluation);
  return {
    id: model.id, name: model.name, provider: model.provider,
    ...entry.evidence,
    ollamaId: model.ollamaId, sourceUrl: model.url, ggufRepo: entry.source?.kind === "huggingface" ? entry.source.repo : undefined,
    quant: quant.name,
    score: best?.score ?? recommendationScore(result, entry.quality, quant.bits),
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
  let quants: Array<AIModel["quants"][number] & { bytes?: number }>;
  const files = !source && model.ggufDownload ? [model.ggufDownload] : publishedFiles(model, source);
  if (files.length) {
    quants = files.map(file => measuredQuant(file.quant, file.bytes)).sort((a, b) => b.bits - a.bits);
  } else {
    quants = [...model.quants].sort((a, b) => b.bits - a.bits);
  }

  return {
    model, id, name, ollama, ollamaFamily, compactId, compactOllama, compactName, repo, ggufRepo,
    filename: id.endsWith(".gguf") ? id : `${id}.gguf`,
    current: !model.lineage || lineages.get(model.lineage) === model,
    quants, source, restriction: runtimeRestriction(id),
    evaluation: { activeParamsBillions: inferenceParamsBillions(model), memoryProfile: model.memoryProfile },
    quality: modelQuality(model),
    evidence: getModelEvidence(model),
    url: model.url.toLowerCase().replace(/\/$/, ""),
    terms: [model.family, model.provider, ...model.useCase].map(term => term.toLowerCase()),
    haystack: [name, model.provider, model.family, id, ollama, ...model.useCase].join(" ").toLowerCase(),
  };
});
type CatalogEntry = typeof searchIndex[number];
const currentCatalog = searchIndex.filter(entry => entry.current && entry.source && !entry.restriction);
export const catalogTasks = [...new Set(currentCatalog.flatMap(entry => entry.model.useCase))].sort();

// Evaluate each downloadable model once. Searching, sorting and scrolling stay
// entirely in memory. An installed file takes precedence over catalog estimates.
export function explorerCatalog(hw: CliHardwareInfo, installed: InstalledModelOption[]) {
  const files = new Map(installed.map(file => [file.id, file]));
  const names = new Set(installed.map(file => `${file.id}.gguf`));
  const rows = [];
  for (const entry of searchIndex) {
    const file = files.get(entry.id);
    if ((!entry.source || entry.restriction) && !file) continue;
    let candidate = entry;
    if (file) {
      const quant = (file.sourceFile ?? file.path).match(/(?:^|[-_.])(I?Q\d[\w_]*|B?F(?:16|32)|MXFP[48]|NVFP4)(?=[.-]|$)/i)?.[1];
      candidate = { ...entry, quants: [measuredQuant(quant?.toUpperCase() ?? "GGUF", file.sizeBytes)] };
    }
    const match = pickBestQuant(candidate, hw, names, {}, true);
    if (match) rows.push({ match, model: entry.model, current: entry.current, file });
  }
  return rows.sort((a, b) => compareRecommendations(a.match, b.match));
}

export function quantChoices(id: string, hw: CliHardwareInfo): RecommendedModel[] {
  const entry = searchIndex.find(item => item.id === id);
  if (!entry?.source || entry.restriction) return [];
  const installed = new Set<string>();
  return entry.quants.flatMap(quant => pickBestQuant(entry, hw, installed, { quant: quant.name }, true) ?? []);
}

function scoreModelQuery(entry: CatalogEntry, q: ReturnType<typeof normalizeQuery>): {
  kind: CatalogMatchKind;
  score: number;
} | null {
  const { id, name, ollama, ollamaFamily, compactId, compactOllama, compactName, repo, ggufRepo } = entry;
  if (id === q.raw || id === q.withoutLatest) {
    return { kind: "exact", score: 1000 };
  }
  // A literal Ollama tag beats an id that only matches once punctuation is
  // dropped: "gemma4:31b" is gemma4-31b-it's tag, not the gemma4-31b base model.
  if (ollama && (ollama === q.raw || ollama === q.withoutLatest)) {
    return { kind: "exact", score: 995 };
  }
  if (compactId === q.compact) {
    return { kind: "exact", score: 992 };
  }
  if (ollama && compactOllama === q.compact) {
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
    if ((!entry.source || entry.restriction) && !(includeUnlistedExact && includeUnfit)) continue;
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

// Explain a named model's absence without putting it in the install list.
export function unavailableModel(query: string, hw: CliHardwareInfo) {
  const token = compactToken(query);
  if (token.length < 3) return;
  // A generic search with restrictive filters (e.g. "qwen --max-size 1")
  // must not blame a single unsupported model for the empty result.
  const matches = searchIndex.filter(item => item.compactId.includes(token)
    || item.compactName.includes(token) || item.compactOllama === token);
  const entry = matches.length === 1 ? matches[0] : matches.find(item =>
    item.compactId === token || item.compactName === token || item.compactOllama === token);
  if (!entry?.restriction) return;
  const match = pickBestQuant(entry, hw, new Set(), {}, true);
  if (match) return { ...match, reason: entry.restriction };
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
