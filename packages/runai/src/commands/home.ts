import * as p from "@clack/prompts";
import { unlink } from "node:fs/promises";
import { RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_PORT } from "../config";
import { listInstalledModelOptions } from "../cli-utils";
import { measuredSpeeds } from "../db";
import { buildExplorerRows, initialExplorer, visibleModels, type ExplorerAction, type ExplorerRow } from "../explorer";
import { selectExplorerAction } from "../explorer-input";
import type { ExplorerScreen } from "../explorer-screen";
import { detectHardware, rankingHardware } from "../hardware";
import { getApiServerIdentity, isPortInUse } from "../process-manager";
import { setPromptFooter } from "../prompt-footer";
import { runtimeClient, runningRuntime } from "../runtime-client";
import { checkForCliUpdate } from "../update";
import { ensureDaemon } from "./daemon";

async function discoverRuntime(screen: ExplorerScreen, autoStart?: string) {
  try {
    const identity = autoStart && process.env.RUNAI_AUTO_SERVE !== "0"
      ? await ensureDaemon(autoStart, RUNAI_DEFAULT_PORT, true)
      : await getApiServerIdentity();
    if (!identity) {
      screen.api = await isPortInUse() ? "busy" : "off";
      return;
    }
    screen.api = "active";
    if (process.env.RUNAI_API_KEY && !identity.requiresKey) {
      screen.notice = "Restart the API to apply RUNAI_API_KEY.";
    }
    const status = await runtimeClient(RUNAI_DEFAULT_PORT, identity).status();
    screen.loadedPath = status.path;
    screen.runtimeContext = status.contextSize;
  } catch (error) {
    if (screen.api !== "active") screen.api = "off";
    screen.notice = error instanceof Error ? error.message : "Local API unavailable.";
  }
}

async function download(row: ExplorerRow): Promise<string | undefined> {
  const match = row.match!;
  const { resolveCatalogDownload, installCatalogModel } = await import("../install");
  const { upsertInstalledModel } = await import("../db");
  const spinner = p.spinner();
  spinner.start(`Checking ${row.name}…`);
  const source = await resolveCatalogDownload(match).finally(() => spinner.stop("Download details"));
  const bytes = source.sizeBytes;
  const size = bytes ? (bytes / 1024 ** 3).toFixed(2) : `~${row.diskGB}`;
  const { reviewDiskSpace } = await import("../pull");
  const partial = bytes ? await reviewDiskSpace(row.id, bytes) : null;
  p.log.info(`${source.repo}\n${source.file}`);
  if (partial) p.log.info(partial);
  if (match.status === "cannot-run") p.log.warn("This model looks too large for this device.");
  const confirmed = await p.confirm({ message: `${partial ? "Resume" : "Download"} ${row.name} · ${match.quant} (${size} GiB)?`, initialValue: false });
  if (confirmed !== true) return;
  const installed = await installCatalogModel(match, undefined, source);
  upsertInstalledModel({ id: row.id, name: row.name, ...installed });
  return `Installed ${row.name}. Press Enter to chat.`;
}

async function performAction(action: ExplorerAction, row: ExplorerRow, screen: ExplorerScreen): Promise<string | undefined> {
  if (action === "refresh") return "Refreshed hardware and models.";
  if (action === "update") {
    const { handleUpdate } = await import("./update");
    await handleUpdate([]);
    return;
  }
  if (action === "download") return download({ ...row, match: screen.variants?.[screen.actionIndex] ?? row.match });
  if (!row?.file) return;
  const { path } = row.file;
  if (action === "api") {
    const { showApi } = await import("./model-actions");
    await showApi(path);
  }
  if (action === "info") {
    const { handleShow } = await import("./show");
    await handleShow(["--model", path]);
    await p.select({ message: row.name, options: [{ value: "back", label: "Back to models" }] });
  }
  if (action === "bench") {
    const { handleBench } = await import("./bench");
    await handleBench(["--model", path]);
    await p.select({ message: row.name, options: [{ value: "back", label: "Back to models" }] });
  }
  if (action === "load") {
    const { loadModelWithProgress } = await import("./model-lifecycle");
    const runtime = runtimeClient(RUNAI_DEFAULT_PORT, await ensureDaemon(path));
    await loadModelWithProgress(path, runtime);
    return `Loaded ${row.name} into memory.`;
  }
  if (action === "unload") {
    await (await runningRuntime())?.unload();
    return "Model unloaded. API still running.";
  }
  if (action === "delete") {
    const ok = await p.confirm({ message: `Permanently delete ${path}?`, initialValue: false });
    if (ok !== true) return;
    if (screen.loadedPath === path) await (await runningRuntime())?.unload();
    const { removeInstalledModelByPath } = await import("../db");
    await unlink(path);
    removeInstalledModelByPath(path);
    return `Removed ${row.name}.`;
  }
}

export async function handleHome(): Promise<void> {
  const state = initialExplorer();
  const controller = new AbortController();
  const update = checkForCliUpdate({ signal: controller.signal }).catch(() => null);
  let autoStart = true;
  let refreshHardware = false;
  let selectedId: string | undefined;
  let notice: string | undefined;
  const metadata = new Map<string, Awaited<ReturnType<typeof import("../llamacpp").getModelInfo>>>();
  try {
    while (true) {
      const [hardware, installed] = await Promise.all([
        refreshHardware ? detectHardware({ force: true }) : rankingHardware(), listInstalledModelOptions(),
      ]);
      if (refreshHardware) metadata.clear();
      refreshHardware = false;
      const catalog = buildExplorerRows(hardware, installed);
      const applyMeasurements = (contextSize: number) => {
        const speeds = measuredSpeeds(hardware, installed, contextSize);
        for (const row of catalog) if (row.file) row.measuredSpeed = speeds.get(row.file.path);
      };
      applyMeasurements(RUNAI_CONTEXT_SIZE);
      const screen: ExplorerScreen = {
        state, hardware, installedCount: installed.length, api: "starting", notice,
        rows: visibleModels(catalog, state), mode: "list", actionIndex: 0,
        pinned: catalog.find(item => item.id === state.pinnedId),
      };
      const restore = (id?: string) => {
        const index = screen.rows.findIndex(row => row.id === id);
        state.index = index >= 0 ? index : Math.max(0, Math.min(state.index, screen.rows.length - 1));
      };
      restore(selectedId);
      const runtime = discoverRuntime(screen, autoStart ? installed[0]?.path : undefined);
      autoStart = false;
      let active = true;
      const action = await selectExplorerAction(screen, catalog, draw => {
        void runtime.then(() => {
          if (!active) return;
          if (screen.runtimeContext && screen.runtimeContext !== RUNAI_CONTEXT_SIZE) applyMeasurements(screen.runtimeContext);
          const keep = state.index || selectedId || state.query || screen.mode !== "list" || screen.pinned
            ? screen.rows[state.index]?.id : undefined;
          screen.rows = visibleModels(catalog, state, screen.loadedPath);
          restore(keep);
          draw();
        });
        void update.then(result => {
          if (active && result?.state === "outdated") { screen.update = result.latest; draw(); }
        });

        // Keep native imports and GGUF metadata reads off the first paint.
        void (async () => {
          for (const row of catalog) {
            if (!active || !row.file) continue;
            const key = `${row.file.path}:${row.file.sizeBytes}`;
            if (!metadata.has(key)) {
              const { getModelInfo } = await import("../llamacpp");
              metadata.set(key, await getModelInfo(row.file.path));
            }
            const info = metadata.get(key)!;
            if (info.contextLength) row.context = info.contextLength;
            if (row.match && info.quantization) row.match.quant = info.quantization;
            if (active) draw();
          }
        })().catch(() => {});
      });
      active = false;
      if (action === "quit") return;
      const row = screen.rows[state.index];
      selectedId = row?.id;
      notice = undefined;
      try {
        await runtime;
        if (action === "chat" && row?.file) {
          const { handleChat } = await import("./chat");
          if (await handleChat(["--model", row.file.path], { allowBackOnCancel: true }) === "exit") return;
        } else {
          refreshHardware = action === "refresh";
          notice = await performAction(action, row!, screen);
          autoStart = action === "download" && !!notice;
        }
      } catch (error) {
        notice = error instanceof Error ? error.message : "Action failed.";
      } finally {
        setPromptFooter("");
      }
    }
  } finally {
    controller.abort();
  }
}
