import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  fetchLatestVersion,
  isCacheFresh,
  isSourceCheckout,
  isVersionNewer,
  normalizeVersionTag,
  parseGitHubLatest,
  parseNpmLatest,
  parseSemver,
} from "../src/update";

describe("normalizeVersionTag", () => {
  test("strips v, runai-, and runai-v prefixes", () => {
    expect(normalizeVersionTag("0.2.1")).toBe("0.2.1");
    expect(normalizeVersionTag("v0.2.1")).toBe("0.2.1");
    expect(normalizeVersionTag("runai-0.2.1")).toBe("0.2.1");
    expect(normalizeVersionTag("runai-v0.2.1")).toBe("0.2.1");
  });
});

describe("parseSemver / isVersionNewer", () => {
  test("parses major.minor.patch", () => {
    expect(parseSemver("1.2.3")).toEqual([1, 2, 3]);
    expect(parseSemver("v1.2.3")).toEqual([1, 2, 3]);
    expect(parseSemver("nope")).toBeNull();
  });

  test("detects a newer latest version", () => {
    expect(isVersionNewer("0.3.0", "0.2.1")).toBe(true);
    expect(isVersionNewer("1.0.0", "0.9.9")).toBe(true);
    expect(isVersionNewer("0.2.1", "0.2.1")).toBe(false);
    expect(isVersionNewer("0.2.0", "0.2.1")).toBe(false);
  });
});

describe("isCacheFresh", () => {
  test("treats a recent check as fresh", () => {
    expect(isCacheFresh({ checkedAt: 1_000, latestVersion: "0.3.0" }, 1_000 + 60_000, 86_400_000)).toBe(true);
  });

  test("treats an expired check as stale", () => {
    expect(isCacheFresh({ checkedAt: 1_000, latestVersion: "0.3.0" }, 1_000 + 86_400_001, 86_400_000)).toBe(false);
  });
});

describe("remote payload parsers", () => {
  test("reads npm latest.version", () => {
    expect(parseNpmLatest({ version: "0.3.0" })).toBe("0.3.0");
    expect(parseNpmLatest({ version: "nope" })).toBeNull();
    expect(parseNpmLatest(null)).toBeNull();
  });

  test("reads GitHub release tag_name", () => {
    expect(parseGitHubLatest({ tag_name: "v0.3.0" })).toBe("0.3.0");
    expect(parseGitHubLatest({ tag_name: "runai-v0.3.0" })).toBe("0.3.0");
    expect(parseGitHubLatest({ tag_name: "nightly" })).toBeNull();
  });
});

describe("isSourceCheckout", () => {
  test("detects a packages/runai source entrypoint", () => {
    expect(isSourceCheckout("/Users/me/canirun.ai/packages/runai/src/cli.ts")).toBe(true);
    expect(isSourceCheckout("/Users/me/.local/share/runai/src/packages/runai/dist/cli.js")).toBe(true);
    expect(isSourceCheckout("/opt/pnpm/global/5/.pnpm/@canirun+runai@0.2.1/node_modules/@canirun/runai/dist/cli.js")).toBe(false);
  });
});

describe("fetchLatestVersion", () => {
  test("uses npm when it returns a version", async () => {
    const fetchImpl = async (input: Parameters<typeof fetch>[0]) => {
      if (new URL(String(input)).origin === "https://registry.npmjs.org") {
        return new Response(JSON.stringify({ version: "0.4.0" }), { status: 200 });
      }
      return new Response("missing", { status: 404 });
    };
    await expect(fetchLatestVersion({ fetchImpl: Object.assign(fetchImpl, { preconnect: fetch.preconnect }) })).resolves.toBe("0.4.0");
  });

  test("falls back to GitHub when npm is unavailable", async () => {
    const fetchImpl = async (input: Parameters<typeof fetch>[0]) => {
      if (new URL(String(input)).origin === "https://api.github.com") {
        return new Response(JSON.stringify({ tag_name: "runai-v0.5.0" }), { status: 200 });
      }
      return new Response("down", { status: 503 });
    };
    await expect(fetchLatestVersion({ fetchImpl: Object.assign(fetchImpl, { preconnect: fetch.preconnect }) })).resolves.toBe("0.5.0");
  });

  test("returns null when both sources fail", async () => {
    const fetchImpl = async () => new Response("down", { status: 503 });
    await expect(fetchLatestVersion({ fetchImpl: Object.assign(fetchImpl, { preconnect: fetch.preconnect }) })).resolves.toBeNull();
  });
});

describe("managed GitHub updates", () => {
  test("only accepts stable release versions", () => {
    for (const tag_name of ["runai-v0.3.0-beta", "runai-v0.3.0 extra", "v01.0.0", "v1.0.1.1", "v1.0.0+build"]) {
      expect(parseGitHubLatest({ tag_name })).toBeNull();
    }
    expect(isCacheFresh({ checkedAt: 9999, latestVersion: "1.0.0" }, 1)).toBe(false);
  });

  test("distinguishes a managed checkout from a developer's working tree", async () => {
    const { managedInstaller } = await import("../src/update");
    expect(managedInstaller("/dev/packages/runai/dist/cli.js", "/home/test")).toBeNull();
    const prefix = "/home/test/.local/share/runai/src/packages/runai";
    expect(managedInstaller(prefix + "/bin/../dist/cli.js", "/home/test")).toBe(prefix + "/install/install.sh");
  });

  test("recognizes an installation under a symlinked home", async () => {
    const { managedInstaller } = await import("../src/update");
    const dir = mkdtempSync(join(tmpdir(), "runai-update-"));
    try {
      const home = join(dir, "alias");
      const pkg = join(home, ".local/share/runai/src/packages/runai");
      symlinkSync(dir, home);
      mkdirSync(join(pkg, "dist"), { recursive: true });
      const entry = join(pkg, "dist/cli.js");
      writeFileSync(entry, "");
      expect(managedInstaller(realpathSync(entry), home)).toBe(join(pkg, "install/install.sh"));
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  test("uses the official release for source builds and falls back to the project manifest", async () => {
    const calls: string[] = [];
    const fetchImpl = async (input: Parameters<typeof fetch>[0]) => {
      calls.push(String(input));
      if (new URL(String(input)).origin === "https://raw.githubusercontent.com") {
        return Response.json({ name: "@canirun/runai", version: "0.2.2" });
      }
      return calls.length === 1 ? Response.json({ tag_name: "runai-v0.2.3" }) : new Response(null, { status: 404 });
    };
    const options = { fetchImpl: Object.assign(fetchImpl, { preconnect: fetch.preconnect }), sourceCheckout: true };
    expect(await fetchLatestVersion(options)).toBe("0.2.3");
    expect(await fetchLatestVersion(options)).toBe("0.2.2");
    expect(calls.map(url => new URL(url).origin)).not.toContain("https://registry.npmjs.org");
  });
});
