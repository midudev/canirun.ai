import * as p from "@clack/prompts";
import { unlink } from "node:fs/promises";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { portNumber } from "../args";
import { rankingHardware } from "../hardware";
import { installCatalogModel } from "../install";
import { catalogOptionLabel, printRecommendations } from "../output";
import { parseCatalogOptions } from "../catalog-options";
import { confirmUnfitInstall, installModelInteractively, installRequestedModel } from "../model-request";
import { searchCatalog, unavailableModel } from "../recommend";
import { sendBrowseTelemetry } from "../telemetry";
import { afterInstall } from "./model-actions";
import { startServer } from "../serve";
import {
  getInstalledModelById,
  isModelFilePresent,
  removeInstalledModelByPath,
  upsertInstalledModel,
} from "../db";
import { getPromptOutput, usePromptLegend } from "../prompt-footer";
import { ANSI, paint } from "../terminal";
import {
  listInstalledModelOptions, resolveServeModel,
  type PromptNavigationOptions,
} from "../cli-utils";

export async function handleBrowse(args: string[]): Promise<void> {
  const { query, limit, filters, json } = parseCatalogOptions("browse", args);
  const hw = await rankingHardware();
  const matches = searchCatalog(query, hw, limit, filters);
  const unavailable = !matches.length ? unavailableModel(query, hw) : undefined;
  sendBrowseTelemetry(query, matches.length);

  if (json) {
    console.log(JSON.stringify({ query, matches, unavailable }, null, 2));
    return;
  }

  if (unavailable) {
    console.log(catalogOptionLabel(unavailable, 0));
    console.log(`   Unavailable · ${unavailable.reason}`);
    return;
  }

  if (!process.stdin.isTTY || !process.stdout.isTTY || matches.length === 0) {
    printRecommendations(matches);
    return;
  }
  p.intro("runai browse");

  const selectMessage = query
    ? `${matches.length} results for "${query}" — select to install`
    : `${matches.length} models — select to install`;

  let visibleCount = Math.min(matches.length, 3);
  let selectedId: string | null = null;

  while (true) {
    const visible = matches.slice(0, visibleCount);
    const hasMore = visibleCount < matches.length;

    usePromptLegend("list");
    const selection = await p.select({
      message: selectMessage,
      output: getPromptOutput(),
      options: [
        ...visible.map((item, index) => ({
          value: item.id,
          label: catalogOptionLabel(item, index),
        })),
        {
          value: "__more__",
          label: hasMore
            ? paint(`＋ Show more options (+3, ${matches.length - visibleCount} remaining)`, ANSI.yellow)
            : paint("＋ No more options", ANSI.gray),
          disabled: !hasMore,
        },
      ],
    });

    if (p.isCancel(selection)) {
      p.outro(`${matches.length} model(s) shown`);
      return;
    }

    if (selection === "__more__") {
      visibleCount = Math.min(visibleCount + 3, matches.length);
      continue;
    }

    selectedId = selection;
    break;
  }

  const model = matches.find((m) => m.id === selectedId);
  if (!model) return;

  if (model.downloaded) {
    const record = getInstalledModelById(model.id) ?? (await listInstalledModelOptions()).find(item => item.id === model.id);
    if (record && isModelFilePresent(record.path)) {
      p.log.info(`${paint(model.name, ANSI.cyan)} is already installed.`);
      usePromptLegend("default");
      const openChat = await p.confirm({
        message: "Open chat?",
        output: getPromptOutput(),
      });
      if (!p.isCancel(openChat) && openChat) {
        const { handleChat } = await import("./chat");
        await handleChat(["--model", record.path]);
      }
      p.outro("Done.");
      return;
    }
  }

  if (!await confirmUnfitInstall(model)) return;
  p.log.step(`Installing ${model.name} [${model.quant}]...`);
  const installed = await installCatalogModel(model, filters.maxSize);
  upsertInstalledModel({
    id: model.id,
    name: model.name,
    path: installed.path,
    sourceUrl: installed.sourceUrl,
    sourceRepo: installed.sourceRepo,
    sourceFile: installed.sourceFile,
  });
  p.log.success(`Installed ${model.id}`);

  await afterInstall(installed.path);
  p.outro("Done.");
}

export async function handlePull(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      name: { type: "string" }, sha256: { type: "string" }, quant: { type: "string" },
    },
  });
  const request = positionals.join(" ");
  if (!request && (values.name || values.quant || values.sha256)) throw new Error("Specify a model ID or URL.");
  const installed = request
    ? await installRequestedModel(request, values.name, values.sha256, values.quant)
    : await installModelInteractively();
  if (!installed) {
    if (!request && !process.stdin.isTTY) {
      throw new Error("Usage: runai pull <model-or-gguf-url> [--name my-model.gguf]");
    }
    return;
  }
  p.log.success(`${installed.alreadyInstalled ? "Already installed" : "Ready"}: ${installed.name}`);

  await afterInstall(installed.path);
}

export async function handleServe(args: string[]): Promise<boolean> {
  const { values } = parseArgs({ args, options: { port: { type: "string" }, model: { type: "string", short: "m" } } });
  const port = portNumber(values.port);
  const model = await resolveServeModel(values.model ? ["--model", values.model] : []);
  if (!model) {
    p.log.error("No model selected. Install one with `runai recommend` or pass `--model`.");
    return false;
  }
  try {
    startServer({ model, port });
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("EADDRINUSE") || message.toLowerCase().includes("port")) {
      p.log.error(`Port ${port} is already in use. Try --port ${port + 1}`);
      return false;
    }
    p.log.error(`Failed to start API server: ${message}`);
    return false;
  }
}

export async function handleDeleteModels(
  _options: PromptNavigationOptions = {},
): Promise<"completed" | "cancelled"> {
  const installed = await listInstalledModelOptions();
  if (installed.length === 0) {
    p.log.warn("No installed models to delete.");
    return "completed";
  }

  usePromptLegend("multiselect");
  const selected = await p.multiselect({
    message: "Select models to delete",
    required: false,
    withGuide: true,
    output: getPromptOutput(),
    options: installed.map((item) => ({
      value: item.path,
      label: `${item.name} (${item.id})`,
      hint: item.path,
    })),
  });

  if (p.isCancel(selected)) return "cancelled";
  if (selected.length === 0) {
    p.log.info("No models selected.");
    return "completed";
  }

  usePromptLegend("default");
  const ok = await p.confirm({
    message: `Delete ${selected.length} model(s)? This action cannot be undone.`,
    initialValue: false,
    output: getPromptOutput(),
  });
  if (p.isCancel(ok)) return "cancelled";
  if (!ok) {
    p.log.info("Delete cancelled.");
    return "completed";
  }

  for (const modelPath of selected) {
    await unlink(modelPath);
    removeInstalledModelByPath(modelPath);
    p.log.success(`Deleted ${basename(modelPath)}`);
  }
  return "completed";
}
