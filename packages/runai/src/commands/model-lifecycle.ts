import * as p from "@clack/prompts";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { portNumber } from "../args";
import { runningRuntime, runtimeClient, type RuntimeClient } from "../runtime-client";
import type { RuntimeStatus } from "../runtime-socket";
import { ensureDaemon } from "./daemon";
import { warmupModel } from "../llamacpp";
import { ProgressBlock } from "../progress";
import { ANSI, paint } from "../terminal";
import { resolveChatModel, stripGguf } from "../cli-utils";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx < 2 ? 0 : 1)} ${units[idx]}`;
}

export async function loadModelWithProgress(modelPath: string, runtime?: RuntimeClient | null): Promise<void> {
  const modelName = stripGguf(basename(modelPath));
  if (!process.stdout.isTTY) {
    if (runtime) await runtime.load(modelPath);
    else await warmupModel(modelPath);
    return;
  }
  if (runtime) {
    const spinner = p.spinner();
    spinner.start("Loading " + modelName);
    try {
      await runtime.load(modelPath);
      spinner.stop(modelName + " ready");
    } catch (error) {
      spinner.stop("Loading failed");
      throw error;
    }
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

const options = { port: { type: "string" }, json: { type: "boolean" } } as const;

function printStatus(port: number, status: RuntimeStatus | null, json = false): void {
  if (json) {
    console.log(JSON.stringify({ running: !!status, loaded: !!status?.path, port, model: null, ...status }, null, 2));
    return;
  }
  if (!status) {
    console.log(`API stopped on port ${port}. Preload a model with ` + "`runai load <id>`.");
    return;
  }
  const { model, memory, keepAliveSeconds, pid, activeRequests, queuedRequests } = status;
  console.log(`Local API · :${port} · PID ${pid} · ${activeRequests} active · ${queuedRequests} queued`);
  if (!model) {
    console.log("No model loaded. Use `runai load <id>` to warm one up.");
    return;
  }
  const idle = keepAliveSeconds > 0 ? `unload after ${keepAliveSeconds}s idle` : "always loaded";
  const rss = memory ? ` · ${formatBytes(memory.rss)} RSS` : "";
  console.log(`${paint(model, ANSI.cyan)}${rss} · ${status.contextSize} context · ${idle}`);
}

export async function handleLoad(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: { ...options, model: { type: "string", short: "m" } },
  });
  const port = portNumber(values.port);
  if (values.model && positionals.length) throw new Error("Specify a single model to load.");
  const modelPath = await resolveChatModel([
    ...(values.model ? ["--model", values.model] : positionals),
    ...(values.json ? ["--json"] : []),
  ], "Load a model into memory");
  if (!modelPath) return;
  const runtime = runtimeClient(port, await ensureDaemon(modelPath, port));
  if (values.json || !process.stdout.isTTY) {
    printStatus(port, await runtime.load(modelPath), values.json);
  } else {
    await loadModelWithProgress(modelPath, runtime);
  }
}

export async function handleUnload(args: string[] = []): Promise<void> {
  const { values } = parseArgs({ args, options });
  const port = portNumber(values.port);
  const runtime = await runningRuntime(port);
  const status = runtime && await runtime.unload();
  if (values.json || !status) printStatus(port, status, values.json);
  else console.log(`No model loaded. API still running on port ${port}.`);
}

export async function handlePs(args: string[] = []): Promise<void> {
  const { values } = parseArgs({ args, options });
  const port = portNumber(values.port);
  const runtime = await runningRuntime(port);
  printStatus(port, runtime && await runtime.status(), values.json);
}
