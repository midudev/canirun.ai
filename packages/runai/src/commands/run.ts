import * as p from "@clack/prompts";
import { parseArgs } from "node:util";
import { installModelInteractively, installRequestedModel } from "../model-request";
import { handleChat } from "./chat";

export async function handleRun(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      model: { type: "string", short: "m" }, sha256: { type: "string" }, quant: { type: "string" },
    },
  });
  const modelName = positionals.join(" ") || values.model;
  if (!modelName && (values.quant || values.sha256)) throw new Error("Specify a model ID or URL.");

  try {
    const installed = modelName
      ? await installRequestedModel(modelName, undefined, values.sha256, values.quant)
      : await installModelInteractively();
    if (!installed) {
      if (!modelName && !process.stdin.isTTY) {
        process.exitCode = 1;
        p.log.error("Usage: runai run <model-name>\n  Example: runai run qwen3.5-4b");
      }
      return;
    }
    p.log.success(`${installed.alreadyInstalled ? "Already installed" : "Ready"}: ${installed.name}`);
    if (!installed.alreadyInstalled) {
      const { afterInstall } = await import("./model-actions");
      await afterInstall(installed.path);
      return;
    }
    if (process.stdin.isTTY && process.stdout.isTTY) await handleChat(["--model", installed.path]);
  } catch (error) {
    p.log.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
