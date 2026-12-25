import { stdout as output } from "node:process";
import { ChatInput, INPUT_PREFIX, visibleInputValue } from "./chat-input";
import {
  ANSI, createMarkdownRenderState, gradientBrand, paint, plainText, renderMarkdownLine,
  truncateAnsi, wrapAnsi,
} from "./terminal";
import { listenForKeys, TerminalView } from "./tui";

export { INPUT_PREFIX, visibleInputValue };
const SPINNER = ["◐", "◓", "◑", "◒"] as const;
const MIN_RENDER_MS = 50;

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
  thinking?: string;
  metrics?: string;
}

export interface ChatLiveState {
  status: "thinking" | "replying";
  thinking: string;
  answer: string;
}

export interface ChatScreenModel {
  modelName: string;
  showThinking: boolean;
  turns: ChatTurn[];
  live: ChatLiveState | null;
  input: string;
  cursor?: number;
  scroll?: number;
  fast?: boolean;
}

export function lastLines(lines: string[], height: number): string[] {
  if (height <= 0) return [];
  if (lines.length >= height) return lines.slice(-height);
  return [...lines, ...Array.from({ length: height - lines.length }, () => "")];
}

function safe(text: string) {
  return plainText(text).replaceAll("\t", "  ");
}

function renderMarkdownBlock(text: string, width: number): string[] {
  const state = createMarkdownRenderState();
  const out: string[] = [];
  for (const line of safe(text).split("\n")) out.push(...wrapAnsi(renderMarkdownLine(line, state), width));
  return out;
}

// Completed turns are immutable. Rewrap them only when their terminal width
// changes, and let discarded conversations be garbage collected.
const wrappedTurns = new WeakMap<ChatTurn, { width: number; lines: string[] }>();
function turnLines(turn: ChatTurn, width: number) {
  const cached = wrappedTurns.get(turn);
  if (cached?.width === width) return cached.lines;
  const lines = turn.role === "user"
    ? [paint("You", ANSI.green), ...wrapAnsi(safe(turn.text), width)]
    : [paint("Assistant", ANSI.cyan), ...renderMarkdownBlock(turn.text, width)];
  if (turn.metrics) lines.push(paint(turn.metrics, ANSI.gray));
  wrappedTurns.set(turn, { width, lines });
  return lines;
}

export function buildTranscriptLines(
  model: ChatScreenModel, width: number, spinnerIndex = 0, limit = Infinity,
): string[] {
  const inner = Math.max(1, width - 2);
  const blocks: string[][] = [];
  const { live } = model;
  let length = 0;
  if (live) {
    const lines: string[] = [];
    if (live.status === "thinking" || (model.showThinking && live.thinking.trim())) {
      const title = live.status === "thinking" ? `${SPINNER[spinnerIndex % SPINNER.length]} Thinking` : "Thought";
      lines.push(paint(title, ANSI.yellow));
      if (model.showThinking && live.thinking.trim()) {
        lines.push(...wrapAnsi(safe(live.thinking.trim()), inner).map(line => paint(line, ANSI.gray)));
      }
    }
    if (live.answer) {
      if (lines.length) lines.push("");
      lines.push(paint("Assistant", ANSI.cyan), ...renderMarkdownBlock(live.answer, inner));
    }
    if (lines.length) {
      blocks.push(lines);
      length = lines.length;
    }
  }
  for (let i = model.turns.length - 1; i >= 0 && length < limit; i--) {
    const lines = turnLines(model.turns[i]!, inner);
    length += lines.length + (blocks.length ? 1 : 0);
    blocks.push(lines);
  }
  const lines: string[] = [];
  for (const block of blocks.reverse()) {
    if (lines.length) lines.push("");
    lines.push(...block);
  }
  return lines;
}

export function getInputCursor(model: ChatScreenModel, cols: number, rows: number) {
  if (model.live) return null;
  return { row: Math.max(1, rows - 1), col: visibleInputValue(model.input, cols, model.cursor).cursorCol };
}

function chatLines(model: ChatScreenModel, cols: number, rows: number, spinnerIndex: number) {
  const width = Math.max(1, cols);
  const height = Math.max(1, rows);
  const bodyHeight = Math.max(1, height - 5);
  const scroll = model.scroll ?? 0;
  const transcript = buildTranscriptLines(model, width, spinnerIndex, bodyHeight + scroll);
  const end = Math.max(bodyHeight, transcript.length - scroll);
  const body = lastLines(transcript.slice(0, end), bodyHeight);
  const header = [
    gradientBrand("runai"), paint(safe(model.modelName).replaceAll("\n", ""), ANSI.cyan),
    model.fast && "fast", model.showThinking && "showing thoughts", scroll && "↑ history",
  ].filter(Boolean).join("  ·  ");
  const hints = model.live ? "Esc stop  ·  Ctrl+T thoughts" : "Enter send  ·  Esc back  ·  ↑ history  ·  PgUp scroll  ·  /help";
  const inputValue = model.live ? paint("Generating…", ANSI.gray)
    : visibleInputValue(model.input, width, model.cursor).text || paint("Ask a question or paste text…", ANSI.gray);
  const rule = paint("─".repeat(width), ANSI.gray);
  const input = paint(INPUT_PREFIX, ANSI.cyan) + inputValue;
  const lines = height >= 6 ? [header, rule, ...body, rule, input, paint(hints, ANSI.gray)]
    : [...body.slice(-Math.max(1, height - 2)), input, hints].slice(-height);
  return lines.map(line => truncateAnsi(line, width));
}

export function renderChatFrame(model: ChatScreenModel, cols: number, rows: number, spinnerIndex = 0): string {
  return "\x1b[H" + chatLines(model, cols, rows, spinnerIndex).join("\n");
}

export class ChatScreen {
  private model: ChatScreenModel;
  private readonly view = new TerminalView(() => this.render(true));
  private spinnerIndex = 0;
  private lastRenderAt = 0;
  private pending: ReturnType<typeof setTimeout> | null = null;
  private spinnerTimer: ReturnType<typeof setInterval> | null = null;

  constructor(modelName: string, fast = false) {
    this.model = { modelName, fast, showThinking: false, turns: [], live: null, input: "" };
  }

  get state(): ChatScreenModel { return this.model; }
  enter(): void { this.view.enter(); }
  exit(): void {
    this.clearTimers();
    this.view.exit();
  }

  set(patch: Partial<ChatScreenModel>, immediate = false): void {
    this.model = { ...this.model, ...patch };
    this.render(immediate);
  }

  toggleThinking() {
    this.set({ showThinking: !this.model.showThinking }, true);
  }

  startLive(): void {
    this.clearTimers();
    this.set({ live: { status: "thinking", thinking: "", answer: "" }, scroll: 0 }, true);
    this.spinnerTimer = setInterval(() => {
      if (this.model.live?.status !== "thinking") return;
      this.spinnerIndex++;
      this.render(true);
    }, 160);
  }

  updateLive(patch: Partial<ChatLiveState>): void {
    if (this.model.live) this.set({ live: { ...this.model.live, ...patch } });
  }

  finishTurn(turn: ChatTurn): void {
    this.clearTimers();
    this.set({ turns: [...this.model.turns, turn], live: null }, true);
  }

  watchHotkeys(cancel: () => void): () => void {
    return listenForKeys((key, paste) => {
      if (paste) return;
      if (key === "\x14") this.toggleThinking();
      if (key === "\x1b") cancel();
    }, () => {});
  }

  async readLine(): Promise<string | null> {
    const history = this.model.turns.filter(turn => turn.role === "user").slice(-50).map(turn => turn.text);
    const editor = new ChatInput(history);
    this.set({ input: "", cursor: 0 }, true);
    return new Promise(resolve => {
      const stop = listenForKeys((key, paste) => {
        if (!paste) {
          if (key === "\x1b" || key === "\n" || key === "\r" || (key === "\x04" && !editor.value)) {
            stop();
            resolve(key === "\n" || key === "\r" ? editor.value : null);
            return;
          }
          if (key === "\x14") return this.toggleThinking();
          if (key === "\x1b[5~" || key === "\x1b[6~") {
            const page = Math.max(1, (output.rows || 24) - 5);
            const max = Math.max(0, buildTranscriptLines(this.model, output.columns || 80).length - page);
            const offset = (this.model.scroll ?? 0) + (key.endsWith("5~") ? page : -page);
            this.model.scroll = Math.max(0, Math.min(max, offset));
            return;
          }
        }
        this.model.scroll = 0;
        editor.edit(key, paste);
      }, () => this.set({ input: editor.value, cursor: editor.cursor }, true));
    });
  }

  render(immediate = false): void {
    const now = performance.now();
    const wait = MIN_RENDER_MS - (now - this.lastRenderAt);
    if (!immediate && wait > 0) {
      this.pending ??= setTimeout(() => this.render(true), wait);
      return;
    }
    if (this.pending) clearTimeout(this.pending);
    this.pending = null;
    this.lastRenderAt = now;
    const cols = output.columns || 80;
    const rows = output.rows || 24;
    this.view.draw(chatLines(this.model, cols, rows, this.spinnerIndex), getInputCursor(this.model, cols, rows));
  }

  private clearTimers(): void {
    if (this.spinnerTimer) clearInterval(this.spinnerTimer);
    this.spinnerTimer = null;
    if (this.pending) clearTimeout(this.pending);
    this.pending = null;
  }
}

export function formatChatMetrics(options: {
  tokensPerSec: number;
  elapsedMs: number;
  thinkingMs?: number;
}): string {
  const parts = [`${options.tokensPerSec.toFixed(1)} tok/s`, `${(options.elapsedMs / 1000).toFixed(2)}s`];
  if (options.thinkingMs) parts.push(`${(options.thinkingMs / 1000).toFixed(2)}s thinking`);
  return parts.join("  ·  ");
}
