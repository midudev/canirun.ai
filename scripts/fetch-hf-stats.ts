#!/usr/bin/env bun
/**
 * Fetches download counts and likes from HuggingFace API for all models.
 * Outputs src/data/hf-stats.json consumed at build time.
 *
 * Usage: bun scripts/fetch-hf-stats.ts
 */

// Read the source directly, so the scheduled workflow needs no install or build.
import { models } from "../packages/models/src/index";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface HFStats {
  downloads: number;
  likes: number;
}

const CONCURRENCY = 4; // Be polite to HF API
const outPath = join(import.meta.dirname, "../src/data/hf-stats.json");
const previous: Record<string, HFStats> = JSON.parse(readFileSync(outPath, "utf8"));

async function fetchStats(hfUrl: string): Promise<HFStats | null> {
  // Extract repo id from URL like https://huggingface.co/meta-llama/Llama-3.1-8B-Instruct
  const match = hfUrl.match(/huggingface\.co\/([^/]+\/[^/]+)/);
  if (!match) return null;

  const repoId = match[1];
  try {
    const res = await fetch(`https://huggingface.co/api/models/${repoId}`, {
      headers: { "User-Agent": "canirun-scraper/1.0" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      downloads: Number(data.downloads) || 0,
      likes: Number(data.likes) || 0,
    };
  } catch {
    return null;
  }
}

const results: (HFStats | null)[] = new Array(models.length).fill(null);
let next = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  while (next < models.length) {
    const index = next++;
    results[index] = await fetchStats(models[index].url);
  }
}));

const fetched = results.filter(Boolean).length;
if (!fetched) throw new Error("Hugging Face returned no stats");

const stats: Record<string, HFStats> = {};
models.forEach((model, index) => {
  const result = results[index];
  if (!result) console.log(`${model.id}: ${previous[model.id] ? "keeping previous stats" : "no stats"}`);
  // A failed request must not drop a model from the popularity ranking.
  const value = result ?? previous[model.id];
  if (value) stats[model.id] = value;
});

writeFileSync(outPath, JSON.stringify(stats, null, 2));
console.log(`Fetched ${fetched}/${models.length} models, wrote ${Object.keys(stats).length} entries`);
