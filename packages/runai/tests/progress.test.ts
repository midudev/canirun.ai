import { EventEmitter } from "node:events";
import { describe, expect, test, vi } from "bun:test";
import { formatEta, ProgressBlock, progressLines } from "../src/progress";
import { displayWidth, stripAnsi } from "../src/terminal";

describe("download progress", () => {
  test("estimates remaining time from remaining bytes and measured speed", () => {
    expect(formatEta(141, 10)).toBe("ETA 15s");
    expect(formatEta(830, 10)).toBe("ETA 1m 23s");
    expect(formatEta(7680, 1)).toBe("ETA 2h 8m");
    expect(formatEta(0, 100)).toBe("");
    expect(formatEta(-10, 100)).toBe("");
    expect(formatEta(100, 0)).toBe("");
    expect(formatEta(100, NaN)).toBe("");
  });

  test("fits both lines without wrapping and prioritizes ETA on narrow terminals", () => {
    const frame = {
      title: "✓ Installing qwen3.6-35b-a3b 超長📦",
      percent: 60,
      details: ["⛁ 2.1 GiB/3.5 GiB  ⚡ 84.4 MiB/s  \x1b[32mETA 17s\x1b[0m", "ETA 17s"],
    };
    for (let columns = 1; columns <= 100; columns++) {
      const [top, bottom] = progressLines(frame, columns);
      expect(displayWidth(top)).toBeLessThan(columns);
      expect(displayWidth(bottom)).toBeLessThan(columns);
      if (columns >= 8) expect(stripAnsi(bottom)).toContain("ETA 17s");
    }
    expect(progressLines(frame, 80)[0]).toContain("█");
    expect(progressLines(frame, 32)[0]).toContain("60%");
    expect(progressLines({ title: "Downloading", details: [] }, 32)).toEqual(["Downloading", ""]);
  });

  test("redraws only the latest frame after a resize and cancels pending draws on clear", () => {
    vi.useFakeTimers();
    const tty = Object.assign(new EventEmitter(), { isTTY: true, columns: 80, rows: 24, write: vi.fn() });
    const block = new ProgressBlock(tty as unknown as typeof process.stdout);
    try {
      const frame = { title: "Installing model", percent: 45, details: ["ETA 5s"] };
      block.update(frame);
      tty.columns = 14;
      tty.emit("resize");
      tty.emit("resize");
      tty.write.mockClear();
      block.update({ ...frame, percent: 50 });
      expect(tty.write).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      expect(tty.write).toHaveBeenCalledTimes(1);
      expect(tty.write).toHaveBeenCalledWith(expect.stringContaining("50%"));
      tty.emit("resize");
      block.clear();
      expect(tty.listenerCount("resize")).toBe(0);
      expect(tty.write).toHaveBeenLastCalledWith("\x1b[?25h");
      tty.write.mockClear();
      vi.runAllTimers();
      expect(tty.write).not.toHaveBeenCalled();
    } finally {
      block.clear();
      vi.useRealTimers();
    }
  });
});
