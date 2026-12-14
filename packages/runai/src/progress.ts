import { displayWidth, truncateAnsi } from "./terminal";

export function formatEta(remaining: number, bytesPerSecond: number): string {
  const seconds = Math.ceil(remaining / bytesPerSecond);
  if (!Number.isFinite(seconds) || seconds <= 0 || bytesPerSecond <= 0) return "";
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return `ETA ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  if (minutes) return `ETA ${minutes}m ${seconds % 60}s`;
  return `ETA ${seconds}s`;
}

interface Frame {
  title: string;
  percent?: number;
  // Most informative first, with compact alternatives for narrow terminals.
  details: string[];
}

export function progressLines(frame: Frame, columns: number): [string, string] {
  const width = Math.max(0, columns - 1);
  const title = frame.title.replace(/\p{Cc}/gu, " ");
  const detail = frame.details.find(text => displayWidth(text) <= width)
    ?? truncateAnsi(frame.details.at(-1) ?? "", width);
  if (frame.percent === undefined) return [truncateAnsi(title, width), detail];

  const pct = Math.max(0, Math.min(100, Math.round(frame.percent)));
  const label = `${pct}%`;
  if (width <= label.length) return [label.slice(0, width), detail];
  const barWidth = Math.min(28, width - displayWidth(title) - 8);
  if (barWidth >= 5) {
    const filled = Math.round(pct * barWidth / 100);
    const bar = "█".repeat(filled) + "░".repeat(barWidth - filled);
    return [`${title} [${bar}] ${label.padStart(4)}`, detail];
  }
  return [`${truncateAnsi(title, width - label.length - 1)} ${label}`, detail];
}

// Keep the cursor at the start of the first row between frames. If the
// terminal reflows old text on resize, it stays below this anchor.
export class ProgressBlock {
  private frame?: Frame;
  private resizeTimer?: ReturnType<typeof setTimeout>;
  private previous: string[] = [];

  constructor(private readonly output = process.stdout) {}

  update(frame: Frame): void {
    if (!this.output.isTTY) return;
    if (!this.frame) {
      this.output.on("resize", this.resize);
      process.once("exit", this.restoreCursor);
      this.output.write("\x1b[?25l");
    }
    this.frame = frame;
    if (!this.resizeTimer) this.draw();
  }

  private readonly resize = () => {
    this.erase();
    // A window drag produces many intermediate sizes. Keep tracking the
    // latest frame, but don't leave text for each intermediate reflow.
    clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = undefined;
      this.draw();
    }, 260);
  };
  private readonly restoreCursor = () => { this.output.write("\x1b[?25h"); };

  private draw(): void {
    if (!this.frame) return;
    const [top, bottom] = progressLines(this.frame, this.output.columns ?? 80);
    const twoRows = (this.output.rows ?? 24) > 1;
    this.previous = twoRows ? [top, bottom] : [top];
    const second = twoRows ? `\r\n\x1b[2K${bottom}\r\x1b[1A` : "\r";
    this.output.write(`\x1b[?7l\r\x1b[2K${top}${second}\x1b[?7h`);
  }

  private erase(): void {
    if (!this.previous.length) return;
    // Erase only the rows occupied by the previous frame, including reflow.
    // Erasing to the end of the screen can push stale lines into tmux history.
    const columns = Math.max(1, this.output.columns ?? 80);
    const rows = this.previous.reduce((n, line) => n + Math.max(1, Math.ceil(displayWidth(line) / columns)), 0);
    this.output.write("\r\x1b[2K\x1b7" + "\x1b[1B\x1b[2K".repeat(rows - 1) + "\x1b8");
    this.previous = [];
  }

  clear(): void {
    if (!this.frame) return;
    clearTimeout(this.resizeTimer);
    this.resizeTimer = undefined;
    this.erase();
    this.frame = undefined;
    this.output.off("resize", this.resize);
    process.off("exit", this.restoreCursor);
    this.restoreCursor();
  }
}
