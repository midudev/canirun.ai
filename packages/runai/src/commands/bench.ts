import * as p from "@clack/prompts";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { positiveInteger, portNumber } from "../args";
import { stripGguf, resolveChatModel } from "../cli-utils";
import { RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_MAX_TOKENS, RUNAI_REQUEST_TIMEOUT_MS } from "../config";
import { saveBenchmark } from "../db";
import { detectHardware } from "../hardware";
import { queueInference, runLlamaChatStreamWithSegments, unloadModel, warmupModel } from "../llamacpp";
import { runningRuntime } from "../runtime-client";
import { ANSI, paint } from "../terminal";

const prompts = [
  "Write a short poem about programming.",
  "Explain how a hash table works in 3 sentences.",
  "What are the main differences between TCP and UDP? Be concise.",
];
const round = (n: number) => Math.round(n * 10) / 10;

export async function handleBench(args: string[]) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      model: { type: "string", short: "m" }, port: { type: "string" },
      rounds: { type: "string" }, "max-tokens": { type: "string" }, json: { type: "boolean" },
      standalone: { type: "boolean" },
    },
  });
  const rounds = positiveInteger(values.rounds, "rounds", 3);
  const limit = Math.min(RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_MAX_TOKENS);
  let maxTokens = positiveInteger(values["max-tokens"], "max-tokens", Math.min(256, limit));
  if (rounds > 20) throw new Error("--rounds cannot exceed 20.");
  if (maxTokens > limit) throw new Error(`--max-tokens is limited to ${limit}.`);
  if (values.model && positionals.length) throw new Error("Specify a single model to benchmark.");
  const modelPath = await resolveChatModel([
    ...(values.model ? ["--model", values.model] : positionals),
    ...(values.json ? ["--json"] : []),
  ], "Benchmark an installed model");
  if (!modelPath) return;
  const model = stripGguf(basename(modelPath));
  const runtime = values.standalone ? null : await runningRuntime(portNumber(values.port));
  const spinner = !values.json && process.stdout.isTTY ? p.spinner() : undefined;
  const results = [];
  let contextSize = RUNAI_CONTEXT_SIZE;
  const run = (prompt: string, tokens: number, onOutput: () => void) => {
    const signal = AbortSignal.timeout(RUNAI_REQUEST_TIMEOUT_MS);
    const options = {
      modelPath, messages: [{ role: "user" as const, content: prompt }],
      params: { temperature: 0, maxTokens: tokens, noThink: true }, signal,
    };
    return runtime ? runtime.chat(options, onOutput)
      : queueInference(() => runLlamaChatStreamWithSegments(options, onOutput), signal);
  };
  spinner?.start(`Warming up ${model}`);
  try {
    if (runtime) {
      const active = await runtime.load(modelPath);
      contextSize = active.contextSize;
      if (values["max-tokens"] === undefined) maxTokens = Math.min(maxTokens, active.maxTokens ?? limit);
    } else await warmupModel(modelPath);
    // Exclude the one-time context allocation and backend initialization.
    await run("Hi", Math.min(4, maxTokens), () => {});
    for (let i = 0; i < rounds; i++) {
      const prompt = prompts[i % prompts.length]!;
      spinner?.message(`${model} · round ${i + 1}/${rounds}`);
      let first: number | undefined;
      const start = performance.now();
      const { completionTokens } = await run(prompt, maxTokens, () => { first ??= performance.now(); });
      const timeMs = Math.max(1, Math.round(performance.now() - start));
      const firstTokenMs = first === undefined ? timeMs : Math.round(first - start);
      const tokensPerSec = round(completionTokens * 1000 / timeMs);
      results.push({ prompt, tokensGenerated: completionTokens, timeMs, tokensPerSec, firstTokenMs });
    }
  } finally {
    spinner?.stop(`${model} · ${results.length}/${rounds} rounds`);
    if (!runtime) await unloadModel();
  }

  const totalTokensGenerated = results.reduce((sum, r) => sum + r.tokensGenerated, 0);
  const avgTokensPerSec = round(results.reduce((sum, r) => sum + r.tokensPerSec, 0) / rounds);
  const avgFirstTokenMs = Math.round(results.reduce((sum, r) => sum + r.firstTokenMs, 0) / rounds);
  const summary = { model, path: modelPath, rounds, avgTokensPerSec, avgFirstTokenMs, totalTokensGenerated, results };
  // Very short smoke checks would displace more representative measurements.
  if (totalTokensGenerated >= 64) saveBenchmark(modelPath, await detectHardware(), avgTokensPerSec, contextSize);

  if (values.json) console.log(JSON.stringify(summary, null, 2));
  else {
    for (const [i, r] of results.entries()) {
      console.log(`Round ${i + 1}   ${r.tokensPerSec} tok/s · ${r.firstTokenMs} ms to first token · ${r.tokensGenerated} tokens`);
    }
    console.log(`${model}   ${paint(`${avgTokensPerSec} tok/s`, ANSI.cyan)} · ${avgFirstTokenMs} ms to first token · average of ${rounds}`);
  }
  return summary;
}
