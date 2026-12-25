import { displayWidth, plainText } from "./terminal";

export const INPUT_PREFIX = "› ";
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function previous(text: string, cursor: number) {
  if (cursor === 0) return 0;
  if (text.charCodeAt(cursor - 1) < 128) return cursor - 1;
  return graphemes.segment(text).containing(cursor - 1)?.index ?? cursor - 1;
}

function next(text: string, cursor: number) {
  if (cursor >= text.length) return text.length;
  if (text.charCodeAt(cursor) < 128 && text.charCodeAt(cursor + 1) < 128) return cursor + 1;
  const cluster = graphemes.segment(text).containing(cursor);
  return cluster ? cluster.index + cluster.segment.length : cursor + 1;
}

export class ChatInput {
  value = "";
  cursor = 0;
  private historyIndex: number;
  private draft = "";

  constructor(private readonly history: string[]) {
    this.historyIndex = history.length;
  }

  private replace(from: number, to: number, text = "") {
    this.value = this.value.slice(0, from) + text + this.value.slice(to);
    this.cursor = from + text.length;
  }

  edit(key: string, paste = false) {
    if (paste) {
      this.replace(this.cursor, this.cursor, plainText(key.replace(/\r\n?/g, "\n")).replaceAll("\t", "  "));
      return;
    }
    const { value, cursor } = this;
    switch (key) {
      case "\x1b[D": case "\x02": this.cursor = previous(value, cursor); break;
      case "\x1b[C": case "\x06": this.cursor = next(value, cursor); break;
      case "\x1b[H": case "\x1b[1~": case "\x01": this.cursor = 0; break;
      case "\x1b[F": case "\x1b[4~": case "\x05": this.cursor = value.length; break;
      case "\x7f": case "\b": this.replace(previous(value, cursor), cursor); break;
      case "\x1b[3~": case "\x04": this.replace(cursor, next(value, cursor)); break;
      case "\x15": this.replace(0, cursor); break;
      case "\x0b": this.replace(cursor, value.length); break;
      case "\x17": this.replace(value.slice(0, cursor).trimEnd().search(/\S*$/), cursor); break;
      case "\x1b[A": case "\x1b[B": {
        if (this.historyIndex === this.history.length) this.draft = this.value;
        const index = this.historyIndex + (key.endsWith("A") ? -1 : 1);
        this.historyIndex = Math.max(0, Math.min(this.history.length, index));
        this.value = this.history[this.historyIndex] ?? this.draft;
        this.cursor = this.value.length;
        break;
      }
      default:
        if (!key.startsWith("\x1b")) this.replace(cursor, cursor, plainText(key));
    }
  }
}

export function visibleInputValue(input: string, width: number, cursor = input.length): { text: string; cursorCol: number } {
  const prefix = displayWidth(INPUT_PREFIX);
  const available = Math.max(1, width - prefix - 1);
  // Only inspect a window around the caret, even after a large paste.
  let start = Math.max(0, cursor - available);
  let end = Math.min(input.length, cursor + available);
  if (start && input.charCodeAt(start) >= 128) start = graphemes.segment(input).containing(start)?.index ?? start;
  if (end < input.length && input.charCodeAt(end) >= 128) end = graphemes.segment(input).containing(end)?.index ?? end;
  const preview = (value: string) => value.replace(/[\n\t]/g, "↵");
  let left = preview(input.slice(start, cursor));
  let right = preview(input.slice(cursor, end));
  if (displayWidth(left) > available || displayWidth(right) > available - displayWidth(left)) {
    const fit = (text: string, space: number, reverse: boolean) => {
      if (space <= 0) return "";
      if (displayWidth(text) <= space) return text;
      const parts = Array.from(graphemes.segment(text), item => item.segment);
      if (reverse) parts.reverse();
      let result = "";
      for (const part of parts) {
        space -= displayWidth(part);
        if (space < 0) break;
        result = reverse ? part + result : result + part;
      }
      return result;
    };
    // Keep part of the text after the caret visible when moving left in a long prompt.
    const reserve = Math.min(displayWidth(right), Math.ceil(available / 3));
    left = fit(left, available - reserve, true);
    right = fit(right, available - displayWidth(left), false);
  }
  return { text: left + right, cursorCol: Math.min(width, prefix + displayWidth(left) + 1) };
}
