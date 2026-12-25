import * as p from "@clack/prompts";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { portNumber } from "../args";
import { runningRuntime, runtimeChatSession, runtimeClient } from "../runtime-client";
import { ensureDaemon } from "./daemon";
import {
  createPersistentChatSession,
  getLoadedModelPath,
  unloadModel,
  type PersistentChatSession,
} from "../llamacpp";
import { loadModelWithProgress } from "./model-lifecycle";
import { pausePromptFooter, resumePromptFooter, setPromptFooter } from "../prompt-footer";
import { ChatScreen, formatChatMetrics } from "../chat-screen";
import {
  accumulateChatChunk,
  createChatStreamState,
  finalizeChatStream,
} from "../chat-stream";
import { RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_MAX_TOKENS } from "../config";
import {
  countGeneratedTokens,
  resolveChatModel,
  stripGguf,
  type ChatOutcome,
  type PromptNavigationOptions,
} from "../cli-utils";

interface StreamedReply {
  answer: string;
  thinking: string;
  hasThinking: boolean;
  thinkingMs: number;
  completionTokens: number;
}

async function streamReply(
  chatSession: PersistentChatSession,
  prompt: string,
  signal: AbortSignal,
  fast: boolean,
  onUpdate: (state: { thinking: string; answer: string; thoughtOpen: boolean }) => void,
): Promise<StreamedReply> {
  let state = createChatStreamState();
  let thinkStartedAt: number | null = null;
  let thinkEndedAt: number | null = null;

  const result = await chatSession.prompt(
    prompt,
    { temperature: 0.7, maxTokens: Math.min(RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_MAX_TOKENS), noThink: fast },
    (chunk) => {
      state = accumulateChatChunk(state, chunk);
      if (state.thinking && !thinkStartedAt) thinkStartedAt = Date.now();
      if (!state.thoughtOpen && state.thinking && !thinkEndedAt) thinkEndedAt = Date.now();
      onUpdate(state);
    },
    signal,
  );

  const finalized = finalizeChatStream(state, result.text);
  const thinkingMs = thinkStartedAt && thinkEndedAt && thinkEndedAt >= thinkStartedAt
    ? thinkEndedAt - thinkStartedAt
    : thinkStartedAt
      ? Math.max(0, Date.now() - thinkStartedAt)
      : 0;
  return {
    answer: finalized.answer,
    thinking: finalized.thinking,
    hasThinking: Boolean(finalized.thinking),
    thinkingMs,
    completionTokens: result.completionTokens,
  };
}

async function runFullscreenChat(
  chatSession: PersistentChatSession,
  modelName: string,
  fast: boolean,
): Promise<"back" | "exit"> {
  const screen = new ChatScreen(modelName, fast);
  pausePromptFooter();
  screen.enter();
  try {
    while (true) {
      const raw = await screen.readLine();
      if (raw === null) return "back";
      const prompt = raw.trim();
      if (!prompt) continue;
      if (prompt === "/think" || prompt === "/thinking") {
        screen.toggleThinking();
        continue;
      }
      if (prompt === "/exit" || prompt === "/quit") return "exit";
      if (prompt === "/clear") {
        chatSession.clear();
        screen.set({ turns: [], scroll: 0 }, true);
        continue;
      }
      if (prompt === "/fast") {
        screen.set({ fast: !screen.state.fast }, true);
        continue;
      }
      if (prompt === "/help") {
        screen.finishTurn({ role: "assistant", text: [
          "/clear   Start a fresh conversation",
          "/fast    Toggle zero thought budget on supported models",
          "/think   Show or hide live thoughts (Ctrl+T)",
          "/exit    Quit runai",
          "Esc stops a reply or returns to the previous screen.",
          "Use ↑/↓ for prompts, PgUp/PgDn to scroll and Ctrl+U to clear the line.",
        ].join("\n") });
        continue;
      }

      screen.set({ turns: [...screen.state.turns, { role: "user", text: prompt }], input: "" }, true);
      screen.startLive();
      const controller = new AbortController();
      const stopHotkeys = screen.watchHotkeys(() => controller.abort());
      const startedAt = Date.now();
      try {
        const reply = await streamReply(chatSession, prompt, controller.signal, !!screen.state.fast, (live) => {
          screen.updateLive({
            status: live.thoughtOpen && !live.answer ? "thinking" : live.answer ? "replying" : "thinking",
            thinking: live.thinking,
            answer: live.answer,
          });
        });
        const elapsedMs = Math.max(1, Date.now() - startedAt);
        const tokens = countGeneratedTokens(
          reply.thinking,
          reply.answer,
          reply.completionTokens,
        );
        screen.finishTurn({
          role: "assistant",
          text: reply.answer || "…",
          thinking: reply.thinking,
          metrics: formatChatMetrics({
            tokensPerSec: tokens / (elapsedMs / 1000),
            elapsedMs,
            thinkingMs: reply.hasThinking ? reply.thinkingMs : undefined,
          }),
        });
      } catch (error) {
        screen.finishTurn({
          role: "assistant",
          text: controller.signal.aborted ? "Stopped. Press ↑ to edit and retry." : error instanceof Error ? error.message : "Inference failed",
        });
      } finally {
        stopHotkeys();
      }
    }
  } finally {
    screen.exit();
    resumePromptFooter();
    setPromptFooter("");
  }
}

export async function handleChat(
  args: string[],
  options: PromptNavigationOptions = {},
): Promise<ChatOutcome> {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      model: { type: "string", short: "m" }, port: { type: "string" },
      "no-think": { type: "boolean" }, standalone: { type: "boolean" },
    },
  });
  const port = portNumber(values.port);
  if (values.model && positionals.length) throw new Error("Specify a single model for chat.");
  const modelPath = await resolveChatModel(values.model ? ["--model", values.model] : positionals);
  if (!modelPath) return "back";
  let runtime = values.standalone ? null : await runningRuntime(port);
  if (!runtime && !values.standalone && !options.allowBackOnCancel && process.env.RUNAI_AUTO_SERVE !== "0") {
    try {
      runtime = runtimeClient(port, await ensureDaemon(modelPath, port));
    } catch (error) {
      p.log.warn(error instanceof Error ? error.message : "Local API unavailable. Using standalone chat.");
    }
  }

  let chatSession: PersistentChatSession | undefined;
  try {
    const status = await runtime?.status();
    const loaded = status ? status.path : getLoadedModelPath();
    if (loaded !== modelPath) await loadModelWithProgress(modelPath, runtime);
    chatSession = runtime ? runtimeChatSession(runtime, modelPath, status?.maxTokens) : await createPersistentChatSession(modelPath);
    return await runFullscreenChat(chatSession, stripGguf(basename(modelPath)), !!values["no-think"]);
  } finally {
    await chatSession?.dispose();
    if (!runtime) await unloadModel();
    setPromptFooter("");
  }
}
