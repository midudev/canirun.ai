import type { AIModel } from "./index.js";
import snapshot from "./intelligence-index.json";

export const INTELLIGENCE_INDEX_VERSION = snapshot.version;

interface IndexRecord {
  slug: string;
  score: number;
  version: string;
  article?: string;
}

const entries: Readonly<Record<string, IndexRecord>> = snapshot.models;

export function getIntelligenceIndex(id: string) {
  if (!Object.hasOwn(entries, id)) return null;
  const { score, version, slug, article } = entries[id]!;
  const path = article ? `articles/${article}` : `models/releases/${slug}`;
  return { score, version, url: `https://artificialanalysis.ai/${path}` };
}

// Keep the JSON contract identical across the CLI and the public API.
export function getModelEvidence(model?: Pick<AIModel, "id" | "releaseDate">) {
  const index = model && getIntelligenceIndex(model.id);
  return {
    releaseDate: model?.releaseDate ?? null,
    intelligenceIndex: index?.score ?? null,
    intelligenceIndexVersion: index?.version ?? null,
    intelligenceIndexUrl: index?.url ?? null,
  };
}

export type ModelEvidence = ReturnType<typeof getModelEvidence>;

function releaseMonth(date: string) {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
}

const referenceMonth = releaseMonth(snapshot.retrievedAt);

// Scores from different editions aren't on a common scale. Retain a smaller
// signal from an older result by counting only peers it beat in its own
// edition. A handful of historical entries cannot earn the full bonus.
const observations = Object.values(entries);
function historicalBonus(index: IndexRecord) {
  const peers = observations.filter(other => other.version === index.version);
  const wins = peers.filter(other => other.score < index.score).length;
  return 8 * wins / Math.max(10, peers.length - 1);
}

// This is a ranking weight, never a published benchmark.
export function modelQuality(model: Pick<AIModel, "id" | "releaseDate" | "paramsBillions" | "tools" | "thinking">) {
  const index = Object.hasOwn(entries, model.id) ? entries[model.id] : undefined;
  const quality = index?.version === INTELLIGENCE_INDEX_VERSION
    ? index.score
    : Math.min(16, 3.5 * Math.log2(model.paramsBillions + 1)) + (index ? historicalBonus(index) : 0);
  const age = model.releaseDate ? Math.max(0, referenceMonth - releaseMonth(model.releaseDate)) : Infinity;
  const recency = Math.max(0, 12 - age);
  return quality + recency + (model.tools ? 2 : 0) + (model.thinking ? 2 : 0);
}
