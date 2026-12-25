import * as p from "@clack/prompts";
import { parseCatalogOptions } from "../catalog-options";
import { detectHardware, rankingHardware } from "../hardware";
import { installCatalogModel } from "../install";
import { upsertInstalledModel } from "../db";
import { catalogOptionLabel, catalogSearchOption, printHardware, printRecommendations } from "../output";
import { findCatalogMatches, recommendTopModels } from "../recommend";
import { sendRecommendationTelemetry } from "../telemetry";
import { getPromptOutput, usePromptLegend } from "../prompt-footer";
import { parseInstallTokens, type PromptNavigationOptions } from "../cli-utils";
import type { RecommendedModel } from "../types";

// Numbers always refer to the displayed list, including its already installed rows.
export function resolveInstallTargets(
  tokens: string[],
  shown: RecommendedModel[],
  byId: (id: string) => RecommendedModel | undefined = id => shown.find(item => item.id === id),
): RecommendedModel[] {
  const unique = new Map<string, RecommendedModel>();
  if (!tokens.length) throw new Error("Specify a model ID, a row number or all.");
  for (const token of tokens) {
    const id = token.toLowerCase();
    if (id === "all") {
      for (const item of shown) if (!item.downloaded) unique.set(item.id, item);
      continue;
    }
    const model = /^\d+$/.test(id) ? shown[Number(id) - 1] : byId(id);
    if (!model) throw new Error(`Invalid selection "${token}". Choose a listed number or a compatible model ID.`);
    if (!model.downloaded) unique.set(model.id, model);
  }
  return [...unique.values()];
}

async function promptInstallSelection(catalog: RecommendedModel[], limit: number): Promise<string | null> {
  const available = catalog.filter(item => !item.downloaded);
  if (!available.length) {
    p.log.info("All matching models are installed. Open one with `runai chat`.");
    return null;
  }
  let visibleCount = Math.min(available.length, limit);
  while (true) {
    const visible = available.slice(0, visibleCount);
    usePromptLegend("list");
    const selection = await p.select({
      message: "Choose a model to install",
      output: getPromptOutput(),
      options: [
        ...visible.map((item, index) => ({ value: item.id, label: catalogOptionLabel(item, index) })),
        ...(visibleCount < available.length
          ? [{ value: "__more__", label: `Show more (${available.length - visibleCount} remaining)` }] : []),
        { value: "__search__", label: "Search matching models" },
      ],
    });
    if (p.isCancel(selection)) return null;
    if (selection === "__more__") {
      visibleCount = Math.min(visibleCount + 3, available.length);
      continue;
    }
    if (selection !== "__search__") return selection;
    const searched = await p.autocomplete({
      message: "Search models",
      placeholder: "Type a model name...",
      maxItems: 10,
      output: getPromptOutput(),
      options: available.map(catalogSearchOption),
    });
    if (!p.isCancel(searched)) return searched;
  }
}

export async function handleRecommend(
  args: string[],
  options: PromptNavigationOptions & { summary?: boolean } = {},
): Promise<"completed" | "cancelled"> {
  const { filters, limit, dryRun, json, install } = parseCatalogOptions("recommend", args);
  const hw = await (json ? detectHardware() : rankingHardware());
  const catalog = recommendTopModels(hw, Infinity, filters);
  const recommendations = catalog.slice(0, limit);
  if (!options.summary) sendRecommendationTelemetry(hw, recommendations);
  const interactive = !options.summary && process.stdin.isTTY && process.stdout.isTTY && !dryRun && !install && !json;
  if (!json) {
    if (interactive) p.intro("runai recommend");
    printHardware(hw);
    if (!interactive || !catalog.length) printRecommendations(recommendations);
  }
  const input = install ?? (dryRun ? "all" : interactive && catalog.length ? await promptInstallSelection(catalog, limit) : null);
  const targets = input && input.toLowerCase() !== "none"
    ? resolveInstallTargets(parseInstallTokens(input), recommendations, id => {
      // Older versions remain available by explicit ID, never by fuzzy match.
      const current = catalog.find(item => item.id === id);
      if (current) return current;
      const match = findCatalogMatches(id, hw, 1, false, filters)[0];
      if (match?.model.id === id && !["cannot-run", "unknown"].includes(match.model.status)) return match.model;
    }) : [];
  if (json) {
    const plan = dryRun ? { downloads: targets.map(item => item.id) } : {};
    console.log(JSON.stringify({ hardware: hw, recommendations, ...plan }, null, 2));
    return "completed";
  }
  if (!input) return interactive ? "cancelled" : "completed";
  if (!targets.length) {
    if (input.toLowerCase() !== "none") console.log("Nothing to download.");
    return "completed";
  }

  const size = targets.reduce((sum, item) => sum + item.diskNeededGB, 0).toFixed(1);
  console.log(`\n${dryRun ? "Would download" : "Downloading"} ~${size} GiB · ${targets.map(item => item.id).join(", ")}`);
  if (dryRun) return "completed";
  let lastInstalledPath: string | null = null;
  for (const [index, model] of targets.entries()) {
    p.log.step(`Installing ${index + 1}/${targets.length}: ${model.name} (${model.id})`);
    const installed = await installCatalogModel(model, filters.maxSize);
    upsertInstalledModel({ id: model.id, name: model.name, ...installed });
    p.log.success(`Installed ${model.id}`);
    lastInstalledPath = installed.path;
  }
  if (lastInstalledPath) {
    const { afterInstall } = await import("./model-actions");
    if (await afterInstall(lastInstalledPath, options) === "exit") return "cancelled";
  }
  if (!options.onboarding) p.outro("Done.");
  return "completed";
}
