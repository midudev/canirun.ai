import * as p from "@clack/prompts";
import { basename } from "node:path";
import { RUNAI_DEFAULT_PORT } from "../config";
import { getPromptOutput, setPromptFooter, usePromptLegend } from "../prompt-footer";
import { isApiServerActive } from "../process-manager";
import { stripGguf, type PromptNavigationOptions } from "../cli-utils";
import { autoStartApi, ensureDaemon, handleStop } from "./daemon";

const baseUrl = `http://127.0.0.1:${RUNAI_DEFAULT_PORT}/v1`;

export function apiExample(path: string, requiresKey: boolean): string {
  const model = stripGguf(basename(path));
  const body = `{
    "model": ${JSON.stringify(model)},
    "messages": [{"role":"user","content":"Hello!"}]
  }`;
  // Keep the sample safe to paste, even for imported filenames with quotes.
  const args = [
    `curl ${baseUrl}/chat/completions`,
    "-H 'Content-Type: application/json'",
    ...(requiresKey ? ['-H "Authorization: Bearer $RUNAI_API_KEY"'] : []),
    `-d '${body.replaceAll("'", "\\u0027")}'`,
  ];
  return args.join(" \\\n  ");
}

export function apiActionLabel(active: boolean): string {
  return active ? `Local API · ${baseUrl}` : `Start local API · port ${RUNAI_DEFAULT_PORT}`;
}

export async function showApi(path: string): Promise<void> {
  try {
    const { requiresKey } = await ensureDaemon(path);
    p.log.info(`OpenAI-compatible API · ${baseUrl}`);
    // Keep borders and prompt prefixes out of the copyable command.
    console.log(`\n${apiExample(path, requiresKey)}\n`);
    p.log.info("Stop with runai stop");
  } catch (error) {
    p.log.warn(error instanceof Error ? error.message : "Local API unavailable.");
    return;
  }
  usePromptLegend("list");
  const action = await p.select({
    message: "Local API",
    output: getPromptOutput(),
    options: [
      { value: "back", label: "Back" },
      { value: "stop", label: "Stop local API" },
    ],
  });
  if (action !== "stop") return;
  usePromptLegend("default");
  const stop = await p.confirm({
    message: `Stop the local API on port ${RUNAI_DEFAULT_PORT}?`,
    initialValue: false,
    output: getPromptOutput(),
  });
  if (stop !== true) return;
  await handleStop(RUNAI_DEFAULT_PORT);
}

export async function afterInstall(path: string, options: PromptNavigationOptions = {}): Promise<"back" | "exit"> {
  await autoStartApi(path);
  if (!process.stdin.isTTY || !process.stdout.isTTY) return "back";
  const name = stripGguf(basename(path));
  const args = ["--model", path];
  try {
    while (true) {
      const active = await isApiServerActive();
      usePromptLegend("list");
      const action = await p.select({
        message: `What would you like to do with ${name}?`,
        output: getPromptOutput(),
        options: [
          { value: "api", label: apiActionLabel(active), hint: active ? "View example" : "OpenAI-compatible" },
          { value: "chat", label: "Chat with this model" },
          { value: "info", label: "Show model details" },
          { value: "bench", label: "Benchmark speed" },
          { value: "done", label: options.allowBackOnCancel ? "Back to main menu" : "Done" },
        ],
      });
      if (p.isCancel(action) || action === "done") return "back";
      if (action === "api") await showApi(path);
      if (action === "info") await (await import("./show")).handleShow(args);
      if (action === "bench") await (await import("./bench")).handleBench(args);
      if (action === "chat") {
        const { handleChat } = await import("./chat");
        if (await handleChat(args, { allowBackOnCancel: true }) === "exit") return "exit";
      }
    }
  } finally {
    setPromptFooter("");
  }
}
