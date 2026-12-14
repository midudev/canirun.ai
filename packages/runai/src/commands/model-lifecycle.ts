import * as p from "@clack/prompts";
import { basename } from "node:path";
import {
  warmupModel,
  unloadModel,
  isModelLoaded,
  getLoadedModelPath,
  getModelMemoryUsage,
} from "../llamacpp";
import { ProgressBlock } from "../progress";
import { ANSI, paint } from "../terminal";
import { resolveChatModel, stripGguf } from "../cli-utils";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx < 2 ? 0 : 1)} ${units[idx]}`;
}

export async function loadModelWithProgress(modelPath: string): Promise<void> {
  const modelName = stripGguf(basename(modelPath));
  const isTTY = process.stdout.isTTY;

  if (!isTTY) {
    const spinner = p.spinner();
    spinner.start(`Loading ${modelName} into memory...`);
    try { await warmupModel(modelPath); } catch (error) {
      spinner.stop("Failed to load model");
      p.log.error(error instanceof Error ? error.message : "Model loading failed.");
      throw error;
    }
    spinner.stop(`${paint(modelName, ANSI.cyan)} loaded and ready.`);
    return;
  }

  const progress = new ProgressBlock();
  let lastPct = 0;
  const spinnerFrames = ["◐", "◓", "◑", "◒"];
  let spinnerTick = 0;

  const redraw = (pct: number) => {
    const frame = spinnerFrames[spinnerTick % spinnerFrames.length];
    progress.update({
      title: `${frame} Loading ${modelName}`,
      percent: pct,
      details: [paint("⛃ Loading into memory...", ANSI.cyan)],
    });
  };

  const tick = setInterval(() => { spinnerTick++; redraw(lastPct); }, 80);
  redraw(0);

  try {
    await warmupModel(modelPath, (fraction) => {
      const pct = Math.min(100, Math.round(fraction * 100));
      if (pct > lastPct) {
        lastPct = pct;
        redraw(pct);
      }
    });
    clearInterval(tick);
    progress.clear();
    p.log.success(`${paint(modelName, ANSI.cyan)} loaded and ready.`);
  } catch (error) {
    clearInterval(tick);
    progress.clear();
    p.log.error(error instanceof Error ? error.message : "Model loading failed.");
    throw error;
  }
}

export async function handleLoad(args: string[]): Promise<void> {
  let modelPath: string;
  try {
    const resolved = await resolveChatModel(args);
    if (!resolved) return;
    modelPath = resolved;
  } catch (error) {
    p.log.error(error instanceof Error ? error.message : "Unable to resolve model.");
    return;
  }

  const modelName = stripGguf(basename(modelPath));

  if (isModelLoaded() && getLoadedModelPath() === modelPath) {
    p.log.success(`${paint(modelName, ANSI.cyan)} is already loaded.`);
    return;
  }

  try {
    await loadModelWithProgress(modelPath);
  } catch {
    // Error already logged by loadModelWithProgress
  }
}

export async function handleUnload(): Promise<void> {
  if (!isModelLoaded()) {
    p.log.warn("No model is currently loaded.");
    return;
  }

  const modelPath = getLoadedModelPath();
  const modelName = modelPath ? stripGguf(basename(modelPath)) : "unknown";

  const spinner = p.spinner();
  spinner.start(`Unloading ${modelName}...`);
  await unloadModel();
  spinner.stop(`${paint(modelName, ANSI.cyan)} unloaded from memory.`);
}

export async function handlePs(): Promise<void> {
  if (!isModelLoaded()) {
    p.log.info("No model is currently loaded in memory.");
    return;
  }

  const modelPath = getLoadedModelPath()!;
  const modelName = stripGguf(basename(modelPath));
  const mem = getModelMemoryUsage();

  const lines = [
    `${paint("Model", ANSI.gray, true)}  ${paint(modelName, ANSI.cyan)}`,
    `${paint("Path", ANSI.gray, true)}   ${paint(modelPath, ANSI.gray)}`,
  ];

  if (mem) {
    lines.push(`${paint("RSS", ANSI.gray, true)}    ${paint(formatBytes(mem.rss), ANSI.yellow)}`);
    lines.push(`${paint("Heap", ANSI.gray, true)}   ${paint(formatBytes(mem.heapUsed), ANSI.yellow)}`);
  }

  for (const line of lines) {
    p.log.message(line, { symbol: " " });
  }
}
