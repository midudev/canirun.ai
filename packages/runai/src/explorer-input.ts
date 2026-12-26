import { actionsFor, filterKey, visibleModels, type ExplorerAction, type ExplorerRow } from "./explorer";
import { explorerPageSize, helpScrollLimit, renderExplorer, type ExplorerScreen } from "./explorer-screen";
import { listenForKeys, TerminalView } from "./tui";
import { quantChoices } from "./recommend";

export function explorerKey(screen: ExplorerScreen, key: string, paste: boolean, height: number): ExplorerAction | undefined {
  const { rows, state, mode } = screen;
  const row = rows[state.index];
  const enter = key === "\r" || key === "\n";
  const loaded = !!row?.file && row.file.path === screen.loadedPath;
  const compare = () => {
    screen.pinned = screen.pinned ? undefined : row;
    state.pinnedId = screen.pinned?.id;
    screen.mode = "list";
  };
  const review = (): ExplorerAction | undefined => {
    if (!row) return;
    const variants = quantChoices(row.id, screen.hardware);
    if (variants.length < 2) return "download";
    screen.variants = variants;
    screen.actionIndex = Math.max(0, variants.findIndex(m => m.quant === row.match?.quant));
    screen.mode = "variants";
  };
  if (paste) {
    if (mode === "list") filterKey(state, key.replace(/\s+/g, " "), rows.length, explorerPageSize(height));
    return;
  }
  if (mode === "help") {
    if (key === "\x1b[B") screen.actionIndex = Math.min(helpScrollLimit(height), screen.actionIndex + 1);
    else if (key === "\x1b[A") screen.actionIndex = Math.max(0, screen.actionIndex - 1);
    else screen.mode = "list";
    return;
  }
  if (mode === "variants" && screen.variants) {
    const count = screen.variants.length;
    if (key === "\x1b") { screen.mode = "list"; screen.variants = undefined; }
    if (key === "\x1b[A") screen.actionIndex = (screen.actionIndex + count - 1) % count;
    if (key === "\x1b[B") screen.actionIndex = (screen.actionIndex + 1) % count;
    if (enter) return "download";
    return;
  }
  if (mode === "actions") {
    const options = actionsFor(row, loaded, screen.update, !!screen.pinned);
    if (key === "\x1b" || key === "\x0b") screen.mode = "list";
    if (key === "\x1b[A") screen.actionIndex = (screen.actionIndex + options.length - 1) % options.length;
    if (key === "\x1b[B") screen.actionIndex = (screen.actionIndex + 1) % options.length;
    if (enter) {
      const action = options[screen.actionIndex]?.action;
      if (action === "compare") { compare(); return; }
      return action === "download" ? review() : action;
    }
    return;
  }

  screen.notice = undefined;
  if (key === "\x10" || (key === "\x1b" && !state.query && screen.pinned)) { compare(); return; }
  if (key === "\x1b" && !state.query) return "quit";
  if (key === "?") { screen.mode = "help"; screen.actionIndex = 0; return; }
  if (key === "\x0b") { screen.mode = "actions"; screen.actionIndex = 0; return; }
  if (key === "\x12") return "refresh";
  if (enter && row) return row.file ? "chat" : review();
  if (key === "\x01" || key === "\x02" || key === "\x0c") {
    if (!row?.file) {
      screen.notice = "Choose an installed model first. Tab shows installed models.";
      return;
    }
    if (key === "\x01") return "api";
    if (key === "\x02") return "bench";
    return loaded ? "unload" : "load";
  }
  filterKey(state, key, rows.length, explorerPageSize(height));
}

export function selectExplorerAction(
  screen: ExplorerScreen,
  catalog: ExplorerRow[],
  onReady: (draw: () => void) => void,
): Promise<ExplorerAction> {
  const dimensions = () => ({ width: process.stdout.columns || 80, height: process.stdout.rows || 24 });
  return new Promise(resolve => {
    const draw = () => {
      const { width, height } = dimensions();
      view.draw(renderExplorer(screen, width, height));
    };
    const view = new TerminalView(draw);
    // Enable raw input before the first frame invites the user to type.
    const stop = listenForKeys((key, paste) => {
      const { state } = screen;
      const { query, installed, fit, sort } = state;
      const action = explorerKey(screen, key, paste, dimensions().height);
      if (action) {
        stop();
        view.exit();
        resolve(action);
        return;
      }
      if (state.query !== query || state.installed !== installed || state.fit !== fit || state.sort !== sort) {
        screen.rows = visibleModels(catalog, state, screen.loadedPath);
      }
    }, draw);
    view.enter();
    onReady(draw);
  });
}
