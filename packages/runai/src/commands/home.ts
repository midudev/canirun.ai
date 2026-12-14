import * as p from "@clack/prompts";
import { basename } from "node:path";
import { RUNAI_DEFAULT_PORT, RUNAI_VERSION } from "../config";
import { isApiServerActive, isPortInUse } from "../process-manager";
import { autoStartApi } from "./daemon";
import { apiActionLabel, showApi } from "./model-actions";
import { isModelLoaded, getLoadedModelPath, unloadModel } from "../llamacpp";
import { getPromptOutput, usePromptLegend } from "../prompt-footer";
import { ANSI, paint, gradientBrand, pluralize } from "../terminal";
import { listInstalledModelOptions, stripGguf } from "../cli-utils";
import { checkForCliUpdate, type UpdateCheck } from "../update";

function homeIntro(installedCount: number, apiActive: boolean, portInUse: boolean): string {
  const apiLabel = apiActive
    ? paint(`• API ON :${RUNAI_DEFAULT_PORT}`, ANSI.green, true)
    : portInUse
      ? paint(`• PORT IN USE :${RUNAI_DEFAULT_PORT}`, ANSI.magenta, true)
      : paint(`• API OFF :${RUNAI_DEFAULT_PORT}`, ANSI.yellow, true);

  const loadedPath = getLoadedModelPath();
  const loadedLabel = loadedPath
    ? paint(`• ${stripGguf(loadedPath.split("/").pop()!)} loaded`, ANSI.green, true)
    : paint("• no model loaded", ANSI.gray, true);

  return [
    `${gradientBrand("runai")} ${paint(`v${RUNAI_VERSION}`, ANSI.gray, true)}`,
    `   ${paint("local-first AI runtime", ANSI.gray, true)}   ${paint(`• ${installedCount} ${pluralize(installedCount, "model", "models")} installed`, ANSI.cyan, true)}   ${apiLabel}   ${loadedLabel}`,
  ].join("\n");
}

function updateBanner(update: UpdateCheck): string | null {
  if (update.state !== "outdated") return null;
  return `Update available: v${update.current} → v${update.latest}. Run \`runai update\`.`;
}

export async function handleHome(): Promise<void> {
  const pendingUpdate = checkForCliUpdate();
  let firstVisit = true;
  while (true) {
    const [installed, update] = await Promise.all([
      listInstalledModelOptions(),
      pendingUpdate,
    ]);
    if (firstVisit && installed[0]) await autoStartApi(installed[0].path);
    firstVisit = false;
    const apiActive = await isApiServerActive();
    const portInUse = apiActive ? false : await isPortInUse();
    if (installed.length === 0) {
      const { handleRecommend } = await import("./recommend-install");
      const status = await handleRecommend([], {
        allowBackOnCancel: true,
        onboarding: true,
      });
      if (status === "cancelled") return;
      continue;
    }

    const loadedPath = getLoadedModelPath();
    const loadedName = loadedPath ? stripGguf(loadedPath.split("/").pop()!) : null;

    p.intro(homeIntro(installed.length, apiActive, portInUse));
    const banner = updateBanner(update);
    if (banner) p.log.warn(banner);
    usePromptLegend("list");
    const action = await p.select({
      message: "Choose an action:",
      output: getPromptOutput(),
      options: [
        { value: "api", label: apiActionLabel(apiActive), hint: apiActive ? "View example" : "OpenAI-compatible" },
        ...(update.state === "outdated"
          ? [{
              value: "update",
              label: `⬆  Update runai ${paint(`v${update.current} → v${update.latest}`, ANSI.yellow, true)}`,
            }]
          : []),
        { value: "chat", label: "☻  Open an interactive chat session" },
        {
          value: "load",
          label: loadedName
            ? `⚡  Model in memory: ${paint(loadedName, ANSI.green, true)} ${paint("— change or unload", ANSI.gray, true)}`
            : "⚡  Load a model into memory",
        },
        { value: "install", label: "⚙︎  Install more models" },
        { value: "delete", label: "♻  Delete models" },
      ],
    });

    if (p.isCancel(action)) return;

    if (action === "update") {
      const { handleUpdate } = await import("./update");
      await handleUpdate(["--yes"]);
      return;
    }
    if (action === "chat") {
      const { handleChat } = await import("./chat");
      const chatOutcome = await handleChat([], { allowBackOnCancel: true });
      if (chatOutcome === "exit") return;
      continue;
    }
    if (action === "load") {
      usePromptLegend("list");
      const selected = await p.select({
        message: "Select a model to load into memory",
        output: getPromptOutput(),
        options: installed.map((item) => {
          const isLoaded = loadedPath === item.path;
          return {
            value: item.path,
            label: isLoaded
              ? `${item.name} ${paint("(loaded)", ANSI.green, true)}`
              : item.name,
            hint: isLoaded ? "currently in memory" : undefined,
          };
        }),
      });

      if (p.isCancel(selected)) continue;

      if (selected === loadedPath) {
        usePromptLegend("default");
        const shouldUnload = await p.confirm({
          message: `${stripGguf(basename(selected))} is already loaded. Unload it?`,
          output: getPromptOutput(),
        });
        if (!p.isCancel(shouldUnload) && shouldUnload) {
          await unloadModel();
          p.log.success("Model unloaded from memory.");
        }
        continue;
      }

      try {
        const { loadModelWithProgress } = await import("./model-lifecycle");
        await loadModelWithProgress(selected);
      } catch {
        // Error already logged by loadModelWithProgress
      }
      continue;
    }
    if (action === "install") {
      const { handleRecommend } = await import("./recommend-install");
      await handleRecommend([], { allowBackOnCancel: true });
      continue;
    }
    if (action === "delete") {
      const { handleDeleteModels } = await import("./simple");
      const status = await handleDeleteModels({ allowBackOnCancel: true });
      if (status === "completed") p.outro("Done.");
      continue;
    }
    if (action === "api") {
      let path = loadedPath ?? installed[0]!.path;
      if (installed.length > 1) {
        const selected = await p.select({
          message: "Choose a model for the API example",
          initialValue: path,
          output: getPromptOutput(),
          options: installed.map(item => ({ value: item.path, label: item.name })),
        });
        if (p.isCancel(selected)) continue;
        path = selected;
      }
      await showApi(path);
    }
  }
}
