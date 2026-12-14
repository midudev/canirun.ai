import * as p from "@clack/prompts";
import { getArgValue, positionalArgs } from "../cli-utils";
import { installModelInteractively, installRequestedModel } from "../model-request";
import { handleChat } from "./chat";

export async function handleRun(args: string[]): Promise<void> {
  const modelName = positionalArgs(args, ["--model", "--sha256"]).join(" ") || getArgValue(args, "--model");

  try {
    const installed = modelName
      ? await installRequestedModel(modelName, undefined, getArgValue(args, "--sha256"))
      : await installModelInteractively();
    if (!installed) {
      if (!modelName && !process.stdin.isTTY) {
        process.exitCode = 1;
        p.log.error("Usage: runai run <model-name>\n  Example: runai run qwen3.5-4b");
      }
      return;
    }
    p.log.success(`Ready: ${installed.name}`);
    if (!installed.alreadyInstalled) {
      const { afterInstall } = await import("./model-actions");
      await afterInstall(installed.path);
      return;
    }
    await handleChat(["--model", installed.path]);
  } catch (error) {
    p.log.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
