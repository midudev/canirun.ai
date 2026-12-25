import { realpathSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { preparePrivateFile } from "./private-files";
import {
  RUNAI_GITHUB_RELEASES_URL,
  RUNAI_NPM_LATEST_URL,
  RUNAI_UPDATE_CACHE_PATH,
  RUNAI_UPDATE_CHECK_DISABLED,
  RUNAI_UPDATE_CHECK_TTL_MS,
  RUNAI_VERSION,
} from "./config";

const FETCH_TIMEOUT_MS = 2000;

export interface UpdateCache {
  checkedAt: number;
  latestVersion: string;
}

export type UpdateCheck =
  | { state: "current"; current: string; latest: string }
  | { state: "outdated"; current: string; latest: string }
  | { state: "unknown"; current: string };

export interface FetchLatestOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  npmUrl?: string;
  githubUrl?: string;
  sourceCheckout?: boolean;
}

export function normalizeVersionTag(tag: string): string {
  return tag.trim().replace(/^(runai-)?v?/i, "");
}

export function parseSemver(version: string): [number, number, number] | null {
  const match = normalizeVersionTag(version).match(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  if (!match || !match.slice(1).every(part => Number.isSafeInteger(Number(part)))) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isVersionNewer(latest: string, current: string): boolean {
  const next = parseSemver(latest);
  const installed = parseSemver(current);
  if (!next || !installed) return false;
  for (let i = 0; i < 3; i += 1) {
    if (next[i] !== installed[i]) return next[i]! > installed[i]!;
  }
  return false;
}

export function isCacheFresh(cache: UpdateCache, now = Date.now(), ttlMs = RUNAI_UPDATE_CHECK_TTL_MS): boolean {
  return now >= cache.checkedAt && now - cache.checkedAt < ttlMs;
}

export function parseNpmLatest(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const version = (payload as { version?: unknown }).version;
  if (typeof version !== "string" || !parseSemver(version)) return null;
  return normalizeVersionTag(version);
}

export function parseGitHubLatest(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const tag = (payload as { tag_name?: unknown }).tag_name;
  if (typeof tag !== "string") return null;
  if (!/^(?:runai-)?v?\d+\.\d+\.\d+$/.test(tag)) return null;
  const version = normalizeVersionTag(tag);
  return parseSemver(version) ? version : null;
}

function toUpdateCheck(latest: string, current = RUNAI_VERSION): UpdateCheck {
  return isVersionNewer(latest, current)
    ? { state: "outdated", current, latest }
    : { state: "current", current, latest };
}

export function isSourceCheckout(cliPath = process.argv[1] ?? ""): boolean {
  const normalized = cliPath.replaceAll("\\", "/");
  return normalized.includes("/packages/runai/src/")
    || normalized.endsWith("/src/cli.ts")
    || normalized.includes("/packages/runai/dist/cli.js");
}

export function managedInstaller(cliPath = process.argv[1] ?? "", home = homedir()): string | null {
  const pkg = join(home, ".local/share/runai/src/packages/runai");
  const entry = join(pkg, "dist/cli.js");
  if (resolve(cliPath) !== entry) {
    // Bun resolves the entrypoint, while HOME may still use a symlink.
    try {
      if (realpathSync(entry) !== realpathSync(cliPath)) return null;
    } catch {
      return null;
    }
  }
  return join(pkg, "install/install.sh");
}

async function readCache(path = RUNAI_UPDATE_CACHE_PATH): Promise<UpdateCache | null> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf-8")) as Partial<UpdateCache>;
    if (
      typeof parsed.checkedAt === "number"
      && Number.isFinite(parsed.checkedAt)
      && typeof parsed.latestVersion === "string"
      && parseSemver(parsed.latestVersion)
    ) {
      return { checkedAt: parsed.checkedAt, latestVersion: parsed.latestVersion };
    }
  } catch {
    // Missing or invalid cache is fine; the next fetch will replace it.
  }
  return null;
}

async function writeCache(latestVersion: string, path = RUNAI_UPDATE_CACHE_PATH): Promise<void> {
  preparePrivateFile(path);
  const cache: UpdateCache = { checkedAt: Date.now(), latestVersion };
  await writeFile(path, JSON.stringify(cache));
}

async function fetchJson(
  url: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<unknown | null> {
  if (signal?.aborted) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      headers: {
        accept: "application/json",
        "user-agent": `runai/${RUNAI_VERSION}`,
      },
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchLatestVersion(options: FetchLatestOptions = {}): Promise<string | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const githubUrl = options.githubUrl ?? RUNAI_GITHUB_RELEASES_URL;
  if (options.sourceCheckout) {
    const version = parseGitHubLatest(await fetchJson(githubUrl, fetchImpl, options.signal));
    if (version) return version;
    // The branch manifest is informational only. Installation still requires an official release tag.
    const manifest = await fetchJson(
      "https://raw.githubusercontent.com/midudev/canirun.ai/main/packages/runai/package.json", fetchImpl, options.signal,
    );
    return (manifest as { name?: unknown } | null)?.name === "@canirun/runai" ? parseNpmLatest(manifest) : null;
  }
  const npmVersion = parseNpmLatest(await fetchJson(options.npmUrl ?? RUNAI_NPM_LATEST_URL, fetchImpl, options.signal));
  return npmVersion ?? parseGitHubLatest(await fetchJson(githubUrl, fetchImpl, options.signal));
}

export async function checkForCliUpdate(options: {
  force?: boolean;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
} = {}): Promise<UpdateCheck> {
  const current = RUNAI_VERSION;
  if (!options.force && RUNAI_UPDATE_CHECK_DISABLED) {
    return { state: "unknown", current };
  }

  const cache = await readCache();
  if (!options.force && cache && isCacheFresh(cache)) {
    return toUpdateCheck(cache.latestVersion, current);
  }

  const latest = await fetchLatestVersion({ fetchImpl: options.fetchImpl, sourceCheckout: isSourceCheckout(), signal: options.signal });
  if (latest) {
    try {
      await writeCache(latest);
    } catch {
      // Cache write is best-effort; the version check still succeeded.
    }
    return toUpdateCheck(latest, current);
  }

  if (!options.force && cache && isVersionNewer(cache.latestVersion, current)) return toUpdateCheck(cache.latestVersion, current);
  return { state: "unknown", current };
}
