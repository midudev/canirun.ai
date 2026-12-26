// Manual catalog maintenance only. Never fetch the leaderboard on CLI or website startup.
// Preview with bun scripts/update-intelligence.ts. Pass --write after reviewing the diff.
import snapshot from "../packages/models/src/intelligence-index.json";
import references from "../src/data/aa-benchmarks.json";

interface Release {
  slug: string;
  name: string;
  releaseDate: string;
  intelligenceIndex: number | null;
}

type RecordEntry = { slug: string; version: string; score: number; article?: string };

export function parseIndexPage(html: string) {
  // Use AA's release-level results, grouped across reasoning efforts. Reject a
  // changed payload instead of interpreting another benchmark as intelligence.
  const page = html.replaceAll('\\"', '"');
  const version = page.match(/"name":"Artificial Analysis Intelligence Index (v\d+\.\d+(?:\.\d+)?)"/)?.[1];
  const payload = page.match(/"releases":(\[[\s\S]*?\]),"capabilities":/)?.[1];
  if (!version || !payload) throw new Error("Cannot identify the AA release list and index version.");
  const releases = new Map<string, Release>();
  for (const row of JSON.parse(payload) as Release[]) {
    const score = row.intelligenceIndex;
    if (!row.slug || !row.name || releases.has(row.slug) || !/^\d{4}-\d\d-\d\d$/.test(row.releaseDate)
      || (score !== null && (!Number.isFinite(score) || score < 0 || score > 100))) {
      throw new Error(`Unexpected AA release data for ${row.slug}.`);
    }
    releases.set(row.slug, row);
  }
  return { version, releases };
}

export function refreshIndex(page: ReturnType<typeof parseIndexPage>, previous: Record<string, RecordEntry>) {
  const models = { ...previous };
  for (const [id, entry] of Object.entries(previous)) {
    const row = page.releases.get(entry.slug);
    if (!row) throw new Error(`Verify the AA release mapping for ${id} (${entry.slug}).`);
    if (row.intelligenceIndex === null) {
      if (entry.version === page.version) throw new Error(`AA no longer lists a current score for ${id}. Review manually.`);
      continue; // An earlier evaluation remains historical, never a zero or an updated score.
    }
    models[id] = { slug: entry.slug, version: page.version, score: Math.round(row.intelligenceIndex * 10) / 10 };
  }
  return models;
}

if (import.meta.main) {
  const response = await fetch(snapshot.sourceUrl, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`AA returned HTTP ${response.status}`);
  const page = parseIndexPage(await response.text());
  const models = refreshIndex(page, snapshot.models);
  const changed = Object.entries(snapshot.models).filter(([id, old]) => JSON.stringify(old) !== JSON.stringify(models[id]));
  for (const [id, old] of changed) {
    const entry = models[id]!;
    console.log(`${id}  ${old.version} ${old.score} → ${entry.version} ${entry.score}`);
  }
  // Existing links are leads for manual review only. Never infer a score by
  // model name or apply an instruction-tuned result to its base weights.
  for (const [id, ref] of Object.entries(references.models)) {
    if (ref.modality !== "text" || Object.hasOwn(models, id)) continue;
    const slug = ref.aaUrl.match(/^https:\/\/artificialanalysis\.ai\/models\/([^/]+)$/)?.[1];
    if (slug && page.releases.get(slug)?.intelligenceIndex != null) console.log(`Review mapping: ${id} → ${slug}`);
  }
  const current = Object.values(models).filter(entry => entry.version === page.version).length;
  if (!current) throw new Error("No mapped scores for this edition. Review before changing the snapshot.");
  console.log(`${page.version}: ${current} current, ${Object.keys(models).length - current} historical, ${changed.length} changes.`);
  if (Bun.argv.includes("--write")) {
    const retrievedAt = new Date().toISOString().slice(0, 10);
    const next = { ...snapshot, version: page.version, retrievedAt, models };
    await Bun.write(new URL("../packages/models/src/intelligence-index.json", import.meta.url), JSON.stringify(next, null, 2) + "\n");
  }
}
