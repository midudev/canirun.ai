import { nativeMemoryBudgetGB } from "@canirun/compatibility";
import { RUNAI_CONTEXT_SIZE, RUNAI_DEFAULT_PORT, RUNAI_VERSION } from "./config";
import { actionsFor, speed, type ExplorerRow, type ExplorerState } from "./explorer";
import { evidenceLabel, indexLabel } from "./output";
import { unavailableModel } from "./recommend";
import { ANSI, displayWidth, gradientBrand, padAnsi, paint, plainText, strong, truncateAnsi } from "./terminal";
import type { CliHardwareInfo, RecommendedModel } from "./types";

export interface ExplorerScreen {
  hardware: CliHardwareInfo;
  state: ExplorerState;
  rows: ExplorerRow[];
  installedCount: number;
  loadedPath?: string | null;
  runtimeContext?: number;
  api: "starting" | "active" | "off" | "busy";
  mode: "list" | "actions" | "help" | "variants";
  variants?: RecommendedModel[];
  actionIndex: number;
  update?: string;
  notice?: string;
  pinned?: ExplorerRow;
}

const muted = (text: string) => paint(text, ANSI.gray);
const accent = (text: string) => paint(text, ANSI.cyan);
const clean = (text: string) => plainText(text).replace(/[\n\t]/g, " ");
const selected = (text: string) => paint(text, "\x1b[7m");
const contextLabel = (n: number) => n >= 1024 ** 2 ? `${Number((n / 1024 ** 2).toFixed(1))}M`
  : n >= 1024 ? `${Math.round(n / 1024)}K` : String(n);
const size = (n: number) => n < 0.1 ? "<0.1" : n.toFixed(1);

function sides(left: string, right: string, width: number): string {
  const available = width - displayWidth(right) - 2;
  return available < 5 ? truncateAnsi(left, width) : padAnsi(left, available) + "  " + right;
}

function hardwareLine(screen: ExplorerScreen, width: number): string {
  const hw = screen.hardware;
  const device = hw.gpuRenderer || hw.deviceName || hw.cpuName || "CPU";
  const memory = hw.estimatedVRAM && !hw.isAppleSilicon ? `${hw.estimatedVRAM} GB VRAM`
    : `${hw.totalUsableRAM ?? hw.ramGB ?? "?"} GB ${hw.isAppleSilicon ? "unified" : "RAM"}`;
  const backend = hw.computeBackend && hw.computeBackend !== "unknown" ? hw.computeBackend.toUpperCase() : "";
  const summary = [clean(device), width >= 42 ? memory : memory.split(" ").slice(0, 2).join(" "), width >= 74 && backend].filter(Boolean).join(" · ");
  const api = screen.api === "active" ? paint(`● API :${RUNAI_DEFAULT_PORT}`, ANSI.green)
    : screen.api === "busy" ? paint("Port busy", ANSI.yellow) : muted(screen.api === "starting" ? "API …" : "API off");
  return sides(gradientBrand("runai") + "   " + summary, width >= 54 ? api : "", width);
}

function searchLine({ state, rows, installedCount }: ExplorerScreen, width: number): string {
  const scope = state.installed ? `Installed ${rows.length}/${installedCount}` : `${state.fit} ${rows.length}`;
  const filters = `${accent(scope)}   ${muted("←")} ${state.sort} ${muted("→")}`;
  const available = Math.max(4, width - displayWidth(filters) - 4);
  const placeholder = width > 70 ? "Search models, publishers or tasks…" : "Search…";
  const input = state.query ? strong([...state.query].slice(-available).join("")) : muted(placeholder);
  return sides(accent("› ") + input, filters, width);
}

function tableLine(width: number, row?: ExplorerRow, active = false, loaded = false, variants = false): string {
  const match = row?.match;
  const value = row && speed(row);
  const fit = match ? { "can-run": "Fits", "can-run-slow": "Slow", tight: "Tight", "cannot-run": "Large", unknown: "?" }[match.status] : "Local";
  const fields: [string, string, number, number][] = [
    ["AA", match ? indexLabel(match, true) : "—", 6, variants ? Infinity : 46],
    ["Released", match?.releaseDate ?? "—", 9, variants ? Infinity : 57],
    ["Context", row?.context ? contextLabel(row.context) : "—", 8, variants ? Infinity : 114],
    ["Quant", match?.quant ?? "GGUF", 9, variants ? Infinity : 82],
    ["Disk GiB", row ? size(row.diskGB) : "", 9, variants ? 59 : 69],
    ["Mem GB", match ? size(match.memoryNeededGB) : "—", 8, 43],
    ["tok/s", value == null ? "—" : (row?.measuredSpeed ? "✓" : "~") + Math.round(value), 7, 34],
    ["Fit", fit, 6, 26],
  ];
  const metrics = fields.filter(([, , , min]) => width >= min).map(([label, data, cols]) => {
    const field = truncateAnsi(row ? data : label, cols);
    const padded = " ".repeat(Math.max(0, cols - displayWidth(field))) + field;
    if (!active && row && label === "Fit") {
      return paint(padded, fit === "Fits" ? ANSI.green : fit === "Local" ? ANSI.cyan : ANSI.yellow);
    }
    return padded;
  }).join(" ");
  const marker = row?.file ? loaded ? "●" : "✓" : " ";
  const prefix = row?.file ? " " + (active ? marker : accent(marker)) + " " : active ? " › " : "   ";
  const provider = !variants && width >= 101 ? padAnsi(row ? clean(row.provider) : "Publisher", 15) : "";
  const name = padAnsi(row ? clean(row.name) : variants ? "Quantization" : "Model", width - displayWidth(metrics) - displayWidth(provider) - 4);
  const line = prefix + name + " " + (active || !row ? provider : muted(provider)) + metrics;
  return active ? selected(line) : row ? line : muted(line);
}

function details(row: ExplorerRow, screen: ExplorerScreen, width: number): string[] {
  const { hardware, state, rows, loadedPath } = screen;
  const memory = row.match?.memoryNeededGB;
  const total = nativeMemoryBudgetGB(hardware);
  const status = row.file ? (row.file.path === loadedPath ? "Loaded" : "Installed") : row.provider;
  const context = screen.runtimeContext ?? RUNAI_CONTEXT_SIZE;
  const max = row.context && `${contextLabel(row.context)} max`;
  const contextInfo = width >= 76 && max ? `${contextLabel(context)} context (${max})` : max && `${max} context`;
  const title = [accent(clean(row.id)), (row.file || width < 101) && clean(status), contextInfo, row.tasks.join(", ")].filter(Boolean).join(" · ");
  const lines = [sides(title, muted(`${state.index + 1}/${rows.length}`), width)];
  if (total && memory) {
    const bars = width >= 56 ? 12 : 6;
    const filled = Math.min(bars, Math.max(1, Math.round(bars * memory / total)));
    const meter = paint("━".repeat(filled), memory > total ? ANSI.yellow : ANSI.cyan) + muted("─".repeat(bars - filled));
    const remaining = Math.abs(total - memory).toFixed(1);
    const usage = `~${size(memory)} / ${Number(total.toFixed(1))} GB`;
    const headroom = `${remaining} GB ${memory > total ? "over budget" : "headroom"}`;
    lines.push(width < 56 ? `${meter} ${usage} · ${size(row.diskGB)} GiB disk` : `${meter}  ${usage} budget · ${headroom}`);
  } else lines.push(`${size(row.diskGB)} GiB disk · ${clean(row.description)}`);
  return lines;
}

function comparison(row: ExplorerRow, pinned: ExplorerRow) {
  const name = clean(pinned.name);
  if (row.id === pinned.id) return `Pinned ${name} · move to compare · Ctrl+P to unpin`;
  const delta = (a: number, b: number, label: string, smaller = false) => {
    const change = Math.round((a - b) * 10) / 10;
    const color = !change ? ANSI.gray : (change < 0) === smaller ? ANSI.green : ANSI.yellow;
    return paint(`${change > 0 ? "+" : ""}${change} ${label}`, color);
  };
  const currentSpeed = speed(row);
  const baseSpeed = speed(pinned);
  const current = row.match;
  const base = pinned.match;
  const indexDelta = current?.intelligenceIndex != null && base?.intelligenceIndex != null
    && current.intelligenceIndexVersion && current.intelligenceIndexVersion === base.intelligenceIndexVersion
    && delta(current.intelligenceIndex, base.intelligenceIndex, "AA");
  return [
    `vs ${name}`,
    indexDelta,
    currentSpeed && baseSpeed && delta(currentSpeed, baseSpeed, "tok/s"),
    row.match && pinned.match && delta(row.match.memoryNeededGB, pinned.match.memoryNeededGB, "GB memory", true),
    delta(row.diskGB, pinned.diskGB, "GiB disk", true),
  ].filter(Boolean).join(" · ");
}

function hints(items: [string, string][], width: number) {
  let footer = "";
  for (const [key, action] of items) {
    const next = footer + (footer ? "  " : "") + accent(key) + " " + action;
    if (displayWidth(next) <= width) footer = next;
  }
  return footer;
}

export function explorerPageSize(height: number): number {
  return Math.max(1, height - (height >= 21 ? 10 : height >= 18 ? 9 : height >= 12 ? 7 : 5));
}

const help = [
  ["Type", "Find models by name, publisher, task or quant. Try qwen code"],
  ["↑ ↓", "Move through models · PgUp / PgDn jump one page"],
  ["← →", "Sort by best fit, speed, intelligence, newest or size"],
  ["Best", "Balances fit, current AA score, release date and speed"],
  ["AA", "Artificial Analysis Intelligence Index for the full model"],
  ["* / —", "Earlier edition / unscored. Only compare the same edition"],
  ["Tab", "Switch between the catalog and installed models"],
  ["Ctrl+F", "Cycle runnable, comfortable fits and all sizes"],
  ["Enter", "Chat locally or review a download"],
  ["Ctrl+K", "Model actions, including details and removal"],
  ["Ctrl+P", "Compare AA, speed, memory and disk with a pinned model"],
  ["Ctrl+A", "Local API and a curl example"],
  ["Ctrl+L", "Load or unload the selected model"],
  ["Ctrl+B", "Benchmark an installed model"],
  ["Ctrl+R", "Refresh hardware and installed models"],
  ["Esc", "Clear the search, go back or quit"],
  ["✓ / ●", "Installed / currently in memory"],
  ["~ / ✓", "Estimated / measured tokens per second"],
];

export function renderExplorer(screen: ExplorerScreen, cols: number, height: number): string[] {
  const width = Math.max(1, cols - 2);
  const rows = screen.rows;
  const row = rows[screen.state.index];
  const count = explorerPageSize(height);
  const loaded = !!row?.file && row.file.path === screen.loadedPath;
  const lines = [hardwareLine(screen, width)];
  const rule = muted("─".repeat(width));
  if (height >= 18) lines.push("");
  if (screen.mode === "variants" && row && screen.variants?.length) {
    lines.push(strong(clean(row.name)) + muted(` · ${row.provider}`));
    if (height >= 14) lines.push(clean(row.description), muted(evidenceLabel(row.match!)), "");
    lines.push(tableLine(width, undefined, false, false, true), rule);
    const space = Math.max(1, height - lines.length - 2);
    const start = Math.max(0, screen.actionIndex - space + 1);
    for (const [i, match] of screen.variants.slice(start, start + space).entries()) {
      const name = match.quant === row.match?.quant ? `${match.quant} · suggested` : match.quant;
      lines.push(tableLine(width, { ...row, name, match, diskGB: match.diskNeededGB }, start + i === screen.actionIndex, false, true));
    }
    while (lines.length < height - 2) lines.push("");
    const choice = screen.variants[screen.actionIndex]!;
    lines.push(muted(`${choice.quant} · ${choice.diskNeededGB} GiB download · ~${choice.memoryNeededGB} GB memory`));
    lines.push(hints([["Enter", "Review download"], ["Esc", "Back"], ["↑↓", "Select file"]], width));
  } else if (screen.mode === "help") {
    lines.push(strong(`Shortcuts  ·  runai v${RUNAI_VERSION}`), rule);
    const start = screen.actionIndex;
    for (const [key, hint] of help.slice(start, start + Math.max(0, height - lines.length - 1))) {
      lines.push(accent(key!.padEnd(10)) + hint);
    }
    while (lines.length < height - 1) lines.push("");
    lines.push(hints([["Esc", "Back"], ["↑↓", "Scroll"]], width));
  } else if (screen.mode === "actions") {
    lines.push(strong(row ? clean(row.name) : "Actions"), rule);
    const options = actionsFor(row, loaded, screen.update, !!screen.pinned);
    const space = Math.max(1, height - lines.length - 1);
    const start = Math.max(0, screen.actionIndex - space + 1);
    for (const [index, option] of options.slice(start, start + space).entries()) {
      const current = start + index === screen.actionIndex;
      const line = sides((current ? "› " : "  ") + option.label, option.key ?? "", width);
      lines.push(current ? selected(line) : line);
    }
    while (lines.length < height - 1) lines.push("");
    lines.push(hints([["Enter", "Select"], ["Esc", "Back"], ["↑↓", "Move"]], width));
  } else {
    lines.push(searchLine(screen, width), tableLine(width));
    if (height >= 18) lines.push(rule);
    const offset = Math.max(0, screen.state.index - count + 1);
    for (const [i, item] of rows.slice(offset, offset + count).entries()) {
      lines.push(tableLine(width, item, offset + i === screen.state.index, !!item.file && item.file.path === screen.loadedPath));
    }
    if (!rows.length) {
      const missing = !screen.state.installed && unavailableModel(screen.state.query, screen.hardware);
      if (missing && height >= 12) {
        lines.push(strong(missing.name) + " · " + evidenceLabel(missing),
          `${missing.quant} · ${missing.diskNeededGB} GiB disk · ~${missing.memoryNeededGB} GB memory`,
          paint(missing.reason, ANSI.yellow));
      } else {
        lines.push(screen.state.installed && !screen.installedCount ? "No installed models. Tab to browse downloads." :
          "No matches. Esc clears the search · Ctrl+F shows more sizes.");
      }
    }
    const detailCount = height >= 12 ? 2 : 0;
    const extra = height >= 21;
    while (lines.length < height - detailCount - 2 - Number(extra)) lines.push("");
    lines.push(rule);
    if (detailCount) {
      const info = row ? details(row, screen, width) : ["", ""];
      const evidence = row?.match
        ? [evidenceLabel(row.match), width < 82 && row.match.quant].filter(Boolean).join(" · ") : "";
      if (!extra && row?.match) {
        info[0] = width < 58 ? evidence : sides(accent(clean(row.id)), evidence, width);
      }
      if (screen.notice) info[1] = paint(clean(screen.notice), ANSI.yellow);
      else if (row && screen.pinned && !extra) info[1] = comparison(row, screen.pinned);
      else if (screen.update) info[1] = sides(info[1]!, accent(`v${screen.update} available`), width);
      lines.push(...info);
      if (extra) lines.push(row && screen.pinned ? comparison(row, screen.pinned) : muted(evidence));
    }
    const footer: [string, string][] = [];
    if (row) footer.push(["Enter", row.file ? "Chat" : "Download"]);
    footer.push(["Tab", screen.state.installed ? "Catalog" : `Installed ${screen.installedCount}`],
      ["?", "Help"], ["Esc", screen.state.query ? "Clear" : screen.pinned ? "Unpin" : "Quit"], ["^K", "Actions"],
      screen.pinned ? ["↑↓", "Move"] : ["^P", "Compare"], ["^F", "Fit"]);
    lines.push(hints(footer, width));
  }
  return lines.slice(0, height).map(line => " " + truncateAnsi(line, width));
}

export function helpScrollLimit(height: number) {
  return Math.max(0, help.length - Math.max(1, height - (height >= 18 ? 5 : 4)));
}
