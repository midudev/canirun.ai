import { stdin, stdout } from "node:process";
import { ANSI } from "./terminal";

const ESC = "\x1b";
const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

// A read may contain half a UTF-8 character, several keys, or a multiline
// bracketed paste. Pasted content is a single edit and never a command.
export function listenForKeys(onKey: (key: string, paste: boolean) => void, afterBatch: () => void) {
  const decoder = new TextDecoder();
  let buffer = "";
  let stopped = false;
  let escapeTimer: ReturnType<typeof setTimeout> | undefined;
  function onData(chunk: string | Buffer) {
    clearTimeout(escapeTimer);
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    while (buffer && !stopped) {
      if (buffer.startsWith(PASTE_START)) {
        const end = buffer.indexOf(PASTE_END, PASTE_START.length);
        if (end < 0) break;
        const text = buffer.slice(PASTE_START.length, end);
        buffer = buffer.slice(end + PASTE_END.length);
        onKey(text, true);
        continue;
      }
      if (buffer === ESC) {
        escapeTimer = setTimeout(() => { buffer = ""; onKey(ESC, false); afterBatch(); }, 35);
        break;
      }
      let key = String.fromCodePoint(buffer.codePointAt(0)!);
      if (key === ESC) {
        const sequence = buffer.slice(1).match(/^(?:\[[0-?]*[ -/]*[@-~]|O.|[^[O])/);
        if (!sequence && buffer.length < 32) break;
        key = sequence ? ESC + sequence[0] : buffer;
        if (key.startsWith("\x1bO")) key = "\x1b[" + key.slice(2);
      } else if (key >= " " && key !== "\x7f") {
        // Batch type-ahead and non-bracketed pastes.
        key = buffer.split(/\p{Cc}/u, 1)[0] || key;
      }
      buffer = buffer.slice(key.length);
      onKey(key, false);
    }
    if (!stopped) afterBatch();
  }

  const wasRaw = stdin.isRaw;
  stdin.setRawMode(true);
  stdin.ref();
  stdin.on("data", onData);
  stdin.resume();
  return () => {
    stopped = true;
    clearTimeout(escapeTimer);
    stdin.off("data", onData);
    stdin.setRawMode(Boolean(wasRaw));
    stdin.unref();
  };
}

export function changedLines(previous: string[], next: string[]): string {
  let result = "";
  for (let i = 0; i < Math.max(previous.length, next.length); i++) {
    if (previous[i] !== next[i]) {
      result += `\x1b[${i + 1};1H\x1b[2K${next[i] ?? ""}${ANSI.reset}`;
    }
  }
  return result;
}

export class TerminalView {
  private previous: string[] = [];
  private active = false;
  private readonly onResize = () => {
    this.previous = [];
    this.redraw();
  };

  constructor(private readonly redraw: () => void) {}

  enter() {
    this.active = true;
    stdout.write("\x1b[?1049h\x1b[?25l\x1b[?2004h\x1b[2J\x1b[H");
    stdout.on("resize", this.onResize);
    process.once("exit", this.exit);
    this.redraw();
  }

  draw(lines: string[], cursor?: { row: number; col: number } | null) {
    if (!this.active) return;
    const patch = changedLines(this.previous, lines);
    this.previous = lines;
    const position = cursor ? `\x1b[${cursor.row};${cursor.col}H\x1b[6 q\x1b[?25h` : "";
    if (patch || cursor) stdout.write("\x1b[?25l" + patch + position);
  }

  readonly exit = () => {
    if (!this.active) return;
    this.active = false;
    this.previous = [];
    process.off("exit", this.exit);
    stdout.off("resize", this.onResize);
    stdout.write("\x1b[0m\x1b[?2004l\x1b[0 q\x1b[?25h\x1b[?1049l");
  };
}
