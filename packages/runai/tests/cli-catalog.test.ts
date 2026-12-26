import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { cliFixture } from "./cli-fixture";
import { parseCatalogOptions } from "../src/catalog-options";
import { resolveInstallTargets } from "../src/commands/recommend-install";
import { models } from "@canirun/models";
import { recommendTopModels, searchCatalog } from "../src/recommend";
import type { CliHardwareInfo } from "../src/types";

const hw = { totalUsableRAM: 36, ramGB: 36, isAppleSilicon: true, memoryBandwidth: 273 } as CliHardwareInfo;

describe("catalog filters and safe installation plans", () => {
  test("supports intelligence and release ordering in command output", () => {
    using cli = cliFixture();
    const results = cli.run(["recommend", "--sort", "newest", "--top", "10", "--json"]);
    expect(results.status).toBe(0);
    const dates = JSON.parse(results.stdout).recommendations.map((m: { releaseDate: string | null }) => m.releaseDate ?? "");
    expect(dates).toEqual([...dates].sort().reverse());
    const unavailable = cli.run(["browse", "Mistral 5 Nano", "--sort", "intelligence", "--json"]);
    expect(JSON.parse(unavailable.stdout)).toMatchObject({
      matches: [], unavailable: { id: "mistral-5-nano-preview", intelligenceIndex: 33.5 },
    });
    expect(readdirSync(cli.models)).toEqual([]);
  });

  test("ranks matching models before limiting results", () => {
    const results = recommendTopModels(hw, 3, { task: "code", sort: "size", fit: true, maxSize: 10 });
    expect(results).toHaveLength(3);
    for (const result of results) {
      expect(models.find(m => m.id === result.id)?.useCase).toContain("code");
      expect(result.status).toBe("can-run");
      expect(result.diskNeededGB).toBeLessThanOrEqual(10);
    }
    const sizes = results.map(m => m.diskNeededGB);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    const speeds = searchCatalog("qwen", hw, 4, { sort: "speed" }).map(m => m.expectedTokensPerSec ?? 0);
    expect(speeds).toEqual([...speeds].sort((a, b) => b - a));
  });

  test("applies the exact byte limit to a pinned file even if its display size rounds down", () => {
    expect(searchCatalog("qwen3.6-35b-a3b", hw, 1, { maxSize: 20.2 })).toEqual([]);
    expect(searchCatalog("qwen3.6-35b-a3b", hw, 1, { maxSize: 20.3 })).toHaveLength(1);
  });

  test("rejects invalid options before downloading", () => {
    for (const input of [["--task", "bad"], ["--top", "-1"], ["--sort", "bad"], ["--max-size", "0"], ["--install"], ["--install", "1", "--json"]]) {
      expect(() => parseCatalogOptions("recommend", input)).toThrow();
    }
    expect(() => parseCatalogOptions("browse", ["--top", "2"])).toThrow();
    expect(parseCatalogOptions("recommend", ["--", "--top", "5"])).toMatchObject({ limit: 5 });
  });

  test("all and row numbers stay inside the displayed rows, skip installed models and deduplicate", () => {
    const catalog = recommendTopModels(hw, 5).map((item, index) => ({ ...item, downloaded: index === 0 }));
    const shown = catalog.slice(0, 3);
    const byId = (id: string) => catalog.find(m => m.id === id);
    expect(resolveInstallTargets(["1", "2", "all", "2"], shown, byId)).toEqual(shown.slice(1));
    expect(resolveInstallTargets([catalog[4]!.id], shown, byId)).toEqual([catalog[4]!]);
    for (const invalid of ["4", "0", "unknown"]) {
      expect(() => resolveInstallTargets(["2", invalid], shown, byId)).toThrow("Invalid selection");
    }
  });

  test("preview never downloads, even for an explicit superseded ID", () => {
    using cli = cliFixture();
    const result = cli.run(["recommend", "--top", "1", "--install", "all", "--dry-run", "--json"]);
    expect(result.status).toBe(0);
    const { recommendations, downloads } = JSON.parse(result.stdout);
    expect(downloads).toEqual(recommendations.map((item: { id: string }) => item.id));
    expect(downloads.length).toBeLessThanOrEqual(1);
    expect(readdirSync(cli.models)).toEqual([]);
    cli.add("qwen3-0.6b");
    const plan = cli.run(["recommend", "--install", "qwen3-0.6b", "--dry-run", "--json"]);
    expect(JSON.parse(plan.stdout).downloads).toEqual([]);
  });
});

describe("installed models", () => {
  test("a requested precision cannot silently reuse a different file", () => {
    using cli = cliFixture();
    cli.add("qwen3-0.6b");
    const result = cli.run(["pull", "qwen3-0.6b", "--quant", "Q4_K_M"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Cannot use it as Q4_K_M");
    expect(readdirSync(cli.models)).toEqual(["qwen3-0.6b.gguf"]);
  });

  test("discovers manually copied models alongside existing records and sums disk usage", () => {
    using cli = cliFixture();
    cli.add("first");
    expect(JSON.parse(cli.run(["list", "--json"]).stdout).models).toHaveLength(1);
    cli.add("second");
    const result = JSON.parse(cli.run(["list", "--json"]).stdout);
    expect(result.models).toHaveLength(2);
    expect(result.totalBytes).toBe(8);
  });

  test("an unknown or ambiguous ID fails without falling back to an arbitrary file", () => {
    using cli = cliFixture();
    cli.add("first");
    const missing = cli.run(["show", "other", "--json"]);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("not installed");
    cli.add("first-v2");
    const ambiguous = cli.run(["show", "fir"]);
    expect(ambiguous.status).toBe(1);
    expect(ambiguous.stderr).toContain("Several models");
  });

  test("pipelines get local recommendations without prompts, downloads or terminal escapes", () => {
    using cli = cliFixture();
    const result = cli.run([]);
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain("\x1b");
    expect(result.stdout).toMatch(/Try: runai|No matching models/);
    const summary = JSON.parse(cli.run(["--json"]).stdout);
    expect(summary.hardware).toBeDefined();
    expect(summary.recommendations.length).toBeLessThanOrEqual(5);
    expect(readdirSync(cli.models)).toEqual([]);
  });

  test("help on a command is side-effect free", () => {
    using cli = cliFixture();
    for (const args of [["--help"], ["pull", "--help"], ["load", "-h"], ["api", "--", "--help"]]) {
      const result = cli.run(args);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Usage:");
    }
  });
});
