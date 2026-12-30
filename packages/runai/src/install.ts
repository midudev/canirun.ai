import { pullModel } from "./pull";
import { getRunaiSource, models } from "@canirun/models";
import { runtimeRestriction } from "./model-support";
import { log } from "@clack/prompts";
import { publishedFiles } from "./published-gguf";
import type { RecommendedModel } from "./types";

interface HuggingFaceModelApi {
  id?: string;
  sha?: string;
  siblings?: Array<{ rfilename: string; size?: number; lfs?: { sha256?: string } }>;
}

const HF_METADATA_TTL_MS = 5 * 60 * 1000;
const metadataCache = new Map<string, {
  expiresAt: number;
  value: Promise<HuggingFaceModelApi | null>;
}>();
export function clearHfResolutionCaches(): void {
  metadataCache.clear();
}

export function getRepoFromModelUrl(modelUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(modelUrl);
  } catch {
    throw new Error(`Invalid model URL: ${modelUrl}`);
  }
  if (parsed.origin !== "https://huggingface.co" || parsed.username || parsed.password) {
    throw new Error(`Unsupported source host (${parsed.hostname}). Only Hugging Face is supported for now.`);
  }
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (parts.length < 2 || !parts.slice(0, 2).every(part => /^[a-z0-9][a-z0-9_.-]*$/i.test(part))) {
    throw new Error(`Cannot parse Hugging Face repo from URL: ${modelUrl}`);
  }
  return `${parts[0]}/${parts[1]}`;
}

function stripNonAlnum(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function scoreCandidate(filename: string, quantName: string): number {
  const lower = filename.toLowerCase();
  const stripped = stripNonAlnum(filename);
  const quantLower = quantName.toLowerCase();
  const quantStripped = stripNonAlnum(quantName);
  let score = 0;
  if (lower.includes(quantLower)) score += 100;
  else if (stripped.includes(quantStripped)) score += 80;
  if (lower.includes("instruct")) score += 5;
  if (lower.includes("chat")) score += 3;
  if (lower.includes("q4_")) score += 2;
  if (lower.includes("q5_")) score += 2;
  if (lower.includes("q6_")) score += 2;
  if (lower.includes("q8_")) score += 1;
  return score;
}

function isMainModelGGUF(fileName: string): boolean {
  const normalized = fileName.toLowerCase();
  const blockedTokens = [
    "mmproj",
    "clip",
    "projector",
    "vision",
    "image",
    "encoder",
    "embed",
    "embedding",
    "rerank",
    "tei",
    "vocoder",
    "tts",
  ];
  return !blockedTokens.some((token) => normalized.includes(token));
}

export function pickBestGGUFFile(files: string[], quantName: string): string | undefined {
  // The installer saves one file. Draft models, projectors and individual shards cannot stand alone.
  const complete = files.filter(filename => !/mmproj|projector|(?:^|[/-])(?:dflash|mtp|dspark)[/-]|\d+-of-\d+\.gguf$/i.test(filename));
  const preferred = complete.filter(isMainModelGGUF);
  let best: string | undefined;
  let bestScore = -1;
  for (const filename of preferred.length ? preferred : complete) {
    const score = scoreCandidate(filename, quantName);
    if (!best || score > bestScore || (score === bestScore && filename.length < best.length)) {
      best = filename;
      bestScore = score;
    }
  }
  return best;
}

async function fetchRepoMetadata(repo: string): Promise<HuggingFaceModelApi | null> {
  const cached = metadataCache.get(repo);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const metadataUrl = `https://huggingface.co/api/models/${repo}?blobs=true`;
  const value = (async () => {
    try {
      const response = await fetch(metadataUrl, { redirect: "error", signal: AbortSignal.timeout(10000) });
      if (!response.ok) return null;
      return await response.json() as HuggingFaceModelApi;
    } catch {
      return null;
    }
  })();
  metadataCache.set(repo, {
    expiresAt: Date.now() + HF_METADATA_TTL_MS,
    value,
  });
  return value;
}

function formatDownloadSize(bytes: number): string {
  const gb = bytes / (1024 ** 3);
  return gb >= 1 ? `${gb.toFixed(1)} GiB` : `${Math.ceil(bytes / (1024 ** 2))} MiB`;
}

type DownloadableModel = Pick<
  RecommendedModel,
  "id" | "name" | "sourceUrl" | "ggufRepo" | "ollamaId" | "quant"
>;

export async function resolveHfGGUFDownload(model: DownloadableModel): Promise<{
  url: string;
  repo: string;
  file: string;
  sizeBytes: number | null;
  sha256: string;
}> {
  const source = getRepoFromModelUrl(model.sourceUrl);
  const [owner, name] = source.split("/");
  const candidates = new Set<string>();
  if (model.ggufRepo && model.ggufRepo.split("/")[0]?.toLowerCase() === owner!.toLowerCase()
    && /^[a-z0-9_.-]+\/[a-z0-9][a-z0-9_.-]*$/i.test(model.ggufRepo)) {
    candidates.add(model.ggufRepo);
  }
  candidates.add(source);
  if (!/-gguf$/i.test(name!)) {
    candidates.add(`${source}-GGUF`);
    if (!/(instruct|chat)/i.test(name!)) candidates.add(`${source}-Instruct-GGUF`);
  }

  async function resolveRepo(repo: string) {
    const metadata = await fetchRepoMetadata(repo);
    if (metadata?.id?.toLowerCase() !== repo.toLowerCase() || !metadata?.sha?.match(/^[a-f0-9]{40}$/i)) return null;
    const files = (metadata.siblings ?? []).filter(f => /\.gguf$/i.test(f.rfilename)
      && /^[a-f0-9]{64}$/i.test(f.lfs?.sha256 ?? "")
      && !/\p{Cc}/u.test(f.rfilename)
      && !f.rfilename.split("/").some(part => !part || part === "." || part === ".."));
    const file = pickBestGGUFFile(files.map(f => f.rfilename), model.quant);
    const info = files.find(f => f.rfilename === file);
    const sha256 = info?.lfs?.sha256;
    if (!file || !sha256) return null;
    const encoded = file.split("/").map(encodeURIComponent).join("/");
    const url = `https://huggingface.co/${repo}/resolve/${metadata.sha}/${encoded}?download=true`;
    return { url, repo, file, sizeBytes: info?.size ?? null, sha256 };
  }

  // Avoid speculative requests on a curated hit. Probe fallbacks in parallel.
  if (model.ggufRepo && candidates.delete(model.ggufRepo)) {
    const preferred = await resolveRepo(model.ggufRepo);
    if (preferred) return preferred;
  }
  for (const result of await Promise.all([...candidates].map(resolveRepo))) {
    if (result) return result;
  }
  throw new Error(`No verifiable GGUF found for ${model.name} from ${owner}. Try \`runai browse\` for installable models or provide a trusted GGUF URL with --sha256.`);
}

export async function resolveCatalogDownload(model: DownloadableModel) {
  // Explicit Hub URLs never inherit a registry pin from a matching filename.
  const entry = models.find(item => item.id === model.id
    && item.ollamaId === model.ollamaId && item.url === model.sourceUrl);
  const reason = entry && runtimeRestriction(entry.id);
  if (reason) throw new Error(`${model.name} · ${reason}`);
  const source = entry ? getRunaiSource(entry) : null;
  if (!source || !entry) return resolveHfGGUFDownload(model);
  const files = publishedFiles(entry, source);
  const expected = files.find(file => file.quant === model.quant);
  if (!expected) throw new Error(`No verified ${model.quant} download for ${model.id}.`);
  if (source.kind === "huggingface") {
    const resolved = await resolveHfGGUFDownload(model);
    // Generic Hub searches can fall back to another quant. A catalog
    // selection must never silently change precision or download size.
    const labeled = resolved.file.toUpperCase().endsWith(`-${model.quant}.GGUF`);
    const single = files.length === 1 && resolved.file === source.repo.split("/")[1]!.replace(/-GGUF$/, ".gguf");
    if (resolved.repo !== source.repo || resolved.sizeBytes !== expected.bytes || (!labeled && !single)) {
      throw new Error(`${model.id} ${model.quant} changed on the publisher's repository. Update runai or choose another file.`);
    }
    return resolved;
  }
  return {
    url: source.url,
    repo: `Ollama library/${source.tag}`,
    file: `${model.id}-${source.quant}.gguf`,
    sizeBytes: source.bytes,
    sha256: source.sha256,
  };
}

export async function installCatalogModel(
  model: DownloadableModel,
  maxSizeGiB?: number,
  download?: Awaited<ReturnType<typeof resolveCatalogDownload>>,
): Promise<{
  path: string;
  sourceRepo: string;
  sourceFile: string;
  sourceUrl: string;
}> {
  const resolved = download ?? await resolveCatalogDownload(model);
  if (maxSizeGiB !== undefined && (!resolved.sizeBytes || resolved.sizeBytes > maxSizeGiB * 1024 ** 3)) {
    const size = resolved.sizeBytes ? formatDownloadSize(resolved.sizeBytes) : "unknown size";
    throw new Error(`Skipping ${model.id} (${size}). Cannot guarantee --max-size ${maxSizeGiB} GiB.`);
  }
  log.info(`Source: ${resolved.repo}`);
  log.info(`File: ${resolved.file}`);
  if (resolved.sizeBytes) log.info(`Download: ${formatDownloadSize(resolved.sizeBytes)}`);
  console.log("");
  const installedPath = await pullModel(resolved.url, `${model.id}.gguf`, model.id, resolved.sha256);
  log.success(`Saved at ${installedPath}`);
  return {
    path: installedPath,
    sourceRepo: resolved.repo,
    sourceFile: resolved.file,
    sourceUrl: resolved.url,
  };
}

export async function installHuggingFaceModel(
  sourceUrl: string,
  id: string,
  quant = "Q4_K_M",
): ReturnType<typeof installCatalogModel> {
  return installCatalogModel({ id, name: id, sourceUrl, quant });
}

