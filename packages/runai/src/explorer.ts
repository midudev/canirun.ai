import type { InstalledModelOption } from "./cli-utils";
import { compareEvidence, explorerCatalog } from "./recommend";
import type { CliHardwareInfo, RecommendedModel } from "./types";
import { plainText } from "./terminal";

export interface ExplorerRow {
  id: string;
  name: string;
  file?: InstalledModelOption;
  match?: RecommendedModel;
  current: boolean;
  provider: string;
  tasks: string[];
  context?: number;
  description: string;
  terms: string;
  diskGB: number;
  measuredSpeed?: number;
}

export type Sort = "Best" | "Speed" | "Size" | "Intelligence" | "Newest";
export type FitFilter = "Runnable" | "Fits" | "All";
export interface ExplorerState {
  query: string;
  installed: boolean;
  sort: Sort;
  fit: FitFilter;
  index: number;
  pinnedId?: string;
}

export function initialExplorer(): ExplorerState {
  return { query: "", installed: false, sort: "Best", fit: "Runnable", index: 0 };
}

function compact(value: string) {
  return value.toLowerCase().replace(/[\s._:/-]+/g, "");
}

export function buildExplorerRows(hw: CliHardwareInfo, installed: InstalledModelOption[]): ExplorerRow[] {
  const local = new Map(installed.map(file => [file.id, file]));
  const rows: ExplorerRow[] = explorerCatalog(hw, installed).map(({ match, model, current, file }) => {
    local.delete(match.id);
    const terms = [match.id, model.name, model.provider, model.family, match.releaseDate, ...model.useCase,
      model.useCase.includes("code") && "coding programming",
      model.ollamaId, model.license, match.quant, model.tools && "tools", model.thinking && "thinking",
    ].filter(Boolean).map(term => compact(String(term))).join(" ");
    return {
      id: match.id, name: match.name, match, file, current, provider: model.provider,
      tasks: model.useCase, description: model.description, context: model.contextLength, terms,
      diskGB: match.diskNeededGB,
    };
  });

  // Imported or manually copied GGUFs need no catalog entry to open chat.
  for (const file of local.values()) {
    rows.push({
      id: file.id, name: file.name, file, current: true, provider: "Local GGUF",
      description: "Installed locally · no catalog estimate", tasks: [],
      terms: compact(file.id + " " + file.name), diskGB: file.sizeBytes / 1024 ** 3,
    });
  }
  return rows;
}

export function speed(row: ExplorerRow): number | undefined {
  return row.measuredSpeed ?? row.match?.expectedTokensPerSec ?? undefined;
}

export function visibleModels(rows: ExplorerRow[], state: ExplorerState, loadedPath?: string | null) {
  const query = state.query.toLowerCase().trim();
  const tokens = query.split(/\s+/).map(compact).filter(Boolean);
  return rows.filter(row => {
    if (state.installed && !row.file) return false;
    if (!row.file && !row.current && !query && state.fit !== "All") return false;
    if (!state.installed && state.fit === "Fits" && row.match?.status !== "can-run") return false;
    if (!row.file && state.fit === "Runnable" && ["cannot-run", "unknown"].includes(row.match!.status)) return false;
    return tokens.every(token => row.terms.includes(token));
  }).sort((a, b) => {
    if (state.sort === "Speed") return (speed(b) ?? -1) - (speed(a) ?? -1);
    if (state.sort === "Size") return a.diskGB - b.diskGB;
    if (state.sort === "Intelligence") return compareEvidence(a.match, b.match, "intelligence");
    if (state.sort === "Newest") return compareEvidence(a.match, b.match, "newest");
    if (query) {
      const exact = Number(b.id === query) - Number(a.id === query);
      if (exact) return exact;
    }
    // Keep an active chat easy to resume. Otherwise preserve the catalog's
    // recommendation order, even when an older model is already installed.
    const priority = (row: ExplorerRow) => row.file && row.file.path === loadedPath
      ? 0 : row.current && row.match?.status === "can-run" ? 1 : row.file ? 2 : 3;
    return priority(a) - priority(b);
  });
}

export function cycle<T>(values: readonly T[], current: T, direction = 1): T {
  return values[(values.indexOf(current) + direction + values.length) % values.length]!;
}

export type ExplorerAction = "chat" | "download" | "api" | "load" | "unload" | "bench" | "compare" |
  "info" | "delete" | "update" | "refresh" | "quit";

export interface ExplorerOption {
  action: ExplorerAction;
  label: string;
  key?: string;
}

export function actionsFor(row: ExplorerRow | undefined, loaded: boolean, update?: string, pinned = false): ExplorerOption[] {
  const actions: ExplorerOption[] = [];
  if (row?.file) {
    actions.push(
      { action: "api", label: "Local API · endpoint and curl example", key: "Ctrl+A" },
      { action: "chat", label: "Open chat" },
      { action: loaded ? "unload" : "load", label: loaded ? "Unload from memory" : "Load into memory", key: "Ctrl+L" },
      { action: "bench", label: "Benchmark on this device", key: "Ctrl+B" },
      { action: "info", label: "Model details" },
      { action: "delete", label: "Delete from disk…" },
    );
  } else if (row) {
    actions.push({ action: "download", label: `Review download · ~${row.diskGB} GiB` });
  }
  if (row) actions.push({ action: "compare", label: pinned ? "End comparison" : "Pin for comparison", key: "Ctrl+P" });
  actions.push({ action: "refresh", label: "Refresh models and hardware", key: "Ctrl+R" });
  // Keep the action under the cursor stable when the background check finishes.
  if (update) actions.push({ action: "update", label: `Update runai to v${update}…` });
  return actions;
}

export function filterKey(state: ExplorerState, key: string, count: number, pageSize: number): void {
  switch (key) {
    case "\x1b[A": state.index--; break;
    case "\x1b[B": state.index++; break;
    case "\x1b[5~": state.index -= pageSize; break;
    case "\x1b[6~": state.index += pageSize; break;
    case "\x1b[H": case "\x1b[1~": state.index = 0; break;
    case "\x1b[F": case "\x1b[4~": state.index = count - 1; break;
    case "\x1b[D": case "\x1b[C":
      state.sort = cycle<Sort>(["Best", "Speed", "Intelligence", "Newest", "Size"], state.sort, key.endsWith("C") ? 1 : -1);
      state.index = 0;
      break;
    case "\t": state.installed = !state.installed; state.index = 0; break;
    case "\x06":
      state.fit = cycle<FitFilter>(["Runnable", "Fits", "All"], state.fit);
      state.installed = false;
      state.index = 0;
      break;
    case "\x15": case "\x1b": state.query = ""; state.index = 0; break;
    case "\x7f": case "\b": state.query = [...state.query].slice(0, -1).join(""); state.index = 0; break;
    default: {
      if (key.startsWith("\x1b") || (key === "/" && !state.query)) return;
      const text = plainText(key).replace(/\s+/g, " ");
      if (!text) return;
      state.query = [...(state.query + text).trimStart()].slice(0, 128).join("");
      state.index = 0;
    }
  }
  state.index = Math.max(0, Math.min(count - 1, state.index));
}
