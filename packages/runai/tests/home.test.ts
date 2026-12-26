import { describe, expect, test } from "bun:test";
import { actionsFor, buildExplorerRows, initialExplorer, visibleModels, type ExplorerRow } from "../src/explorer";
import { explorerKey } from "../src/explorer-input";
import { renderExplorer, type ExplorerScreen } from "../src/explorer-screen";
import { changedLines } from "../src/tui";
import { displayWidth, stripAnsi } from "../src/terminal";
import type { CliHardwareInfo } from "../src/types";
import { cliFixture } from "./cli-fixture";

const hardware = {
  gpuRenderer: "Apple M4 Max", totalUsableRAM: 36, ramGB: 36,
  isAppleSilicon: true, memoryBandwidth: 410, computeBackend: "metal",
} as CliHardwareInfo;
const local = { id: "my-custom", name: "Custom GGUF", path: "/models/custom.gguf", sizeBytes: 123 };
const catalog = buildExplorerRows(hardware, [local]);

function createScreen(): ExplorerScreen {
  const state = initialExplorer();
  return {
    api: "active", installedCount: 1, hardware, state, rows: visibleModels(catalog, state, local.path),
    loadedPath: local.path, mode: "list", actionIndex: 0,
  };
}

describe("runai explorer", () => {
  test("ranks fits ahead of idle local files and supports release and AA filters", () => {
    const screen = createScreen();
    expect(visibleModels(catalog, screen.state)[0]?.file).toBeUndefined();
    expect(screen.rows[0]?.file).toEqual(local);
    for (const sort of ["Speed", "Intelligence", "Newest"]) {
      explorerKey(screen, "\x1b[C", false, 24);
      expect(screen.state.sort).toBe(sort);
    }
    screen.state.query = "2026-03";
    screen.rows = visibleModels(catalog, screen.state);
    expect(screen.rows.length).toBeGreaterThan(0);
    expect(screen.rows.every(row => row.match?.releaseDate === "2026-03")).toBe(true);
    const frame = stripAnsi(renderExplorer(screen, 80, 18).join("\n"));
    expect(frame).toContain("Released");
    expect(frame).toContain("AA");
    expect(frame).toContain(screen.rows[0]!.match!.quant);
  });

  test("only compares AA scores from the same edition", () => {
    const screen = createScreen();
    const first = catalog.find(row => row.id === "qwen3.5-9b")!;
    const second = catalog.find(row => row.id === "qwen3.5-4b")!;
    screen.rows = [first];
    screen.pinned = second;
    const frame = () => stripAnsi(renderExplorer(screen, 112, 24).join("\n"));
    expect(frame()).toContain("+2 AA");
    screen.pinned = { ...second, match: { ...second.match!, intelligenceIndexVersion: "v1.0" } };
    expect(frame()).not.toContain("+2 AA");
    expect(frame()).toContain("GB memory");
  });

  test("opens on the catalog even on the first run, with an explicit download review", () => {
    const screen = createScreen();
    screen.installedCount = 0;
    screen.rows = visibleModels(buildExplorerRows(hardware, []), screen.state);
    const frame = renderExplorer(screen, 90, 24).join("\n");
    expect(frame).toContain("Apple M4 Max");
    expect(frame).toContain("27 GB budget");
    expect(frame).toContain("Search models");
    expect(frame).toContain("tok/s");
    const first = explorerKey(screen, "\r", false, 24);
    expect(first ?? explorerKey(screen, "\r", false, 24)).toBe("download");
    expect(screen.rows.every(row => row.match && row.match.status !== "cannot-run")).toBe(true);
  });

  test("keeps local files accessible and offers the API first even when an update is available", () => {
    const screen = createScreen();
    expect(explorerKey(screen, "\r", false, 24)).toBe("chat");
    expect(explorerKey(screen, "\x01", false, 24)).toBe("api");
    expect(explorerKey(screen, "\x0c", false, 24)).toBe("unload");
    screen.update = "9.0.0";
    explorerKey(screen, "\x0b", false, 24);
    expect(screen.mode).toBe("actions");
    expect(explorerKey(screen, "\r", false, 24)).toBe("api");
    expect(actionsFor(screen.rows[0], true, screen.update).map(x => x.action)).toContain("update");
    const usual = actionsFor(screen.rows[0], true);
    expect(actionsFor(screen.rows[0], true, screen.update).slice(0, usual.length)).toEqual(usual);
  });

  test("compares available files without downloading or losing the selected model", () => {
    const screen = createScreen();
    screen.state.query = "qwen3-8b";
    screen.rows = visibleModels(catalog, screen.state);
    expect(explorerKey(screen, "\r", false, 24)).toBeUndefined();
    expect(screen.mode).toBe("variants");
    const frame = renderExplorer(screen, 90, 24).join("\n");
    expect(frame).toContain("Q4_K_M");
    expect(frame).toContain("Q8_0");
    explorerKey(screen, "\x1b", false, 24);
    expect(screen.mode).toBe("list");
    expect(screen.rows[screen.state.index]?.id).toBe("qwen3-8b");
  });

  test("pinning survives a new search and shows relative speed, memory and disk", () => {
    const screen = createScreen();
    screen.state.query = "qwen3-8b";
    screen.rows = visibleModels(catalog, screen.state);
    explorerKey(screen, "\x10", false, 24);
    explorerKey(screen, "\x15", false, 24);
    explorerKey(screen, "glimmer", false, 24);
    screen.rows = visibleModels(catalog, screen.state);
    const frame = renderExplorer(screen, 108, 24).join("\n");
    expect(frame).toContain("vs Qwen 3 8B");
    expect(frame).toContain("GB memory");
    expect(frame).toContain("GiB disk");
    explorerKey(screen, "\x10", false, 24);
    expect(screen.pinned).toBeUndefined();
  });

  test("applies typed tokens, handles a pasted newline safely and changes sort without losing the query", () => {
    const screen = createScreen();
    expect(explorerKey(screen, "qwen\ncode", true, 20)).toBeUndefined();
    expect(screen.state.query).toBe("qwen code");
    explorerKey(screen, "\x1b[D", false, 20);
    const matches = visibleModels(catalog, screen.state);
    expect(matches.length).toBeGreaterThan(1);
    expect(matches.every(m => m.terms.includes("qwen") && m.terms.includes("code"))).toBe(true);
    const sizes = matches.map(item => item.diskGB);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(explorerKey(screen, "\x1b", false, 20)).toBeUndefined();
    expect(screen.state.query).toBe("");
    explorerKey(screen, "\t", false, 20);
    expect(visibleModels(catalog, screen.state).map(m => m.id)).toEqual([local.id]);
    expect(explorerKey(screen, "\x1b", false, 20)).toBe("quit");
  });

  test("keeps local, measured and estimated values distinct", () => {
    const screen = createScreen();
    const row: ExplorerRow = { ...screen.rows[0]!, measuredSpeed: 123.4 };
    screen.rows = [row, ...screen.rows.slice(1)];
    const frame = renderExplorer(screen, 92, 24).join("\n");
    expect(frame).toContain("✓123");
    expect(frame).toContain("Loaded");
    expect(frame).toContain("~");
    expect(visibleModels(catalog, { ...screen.state, fit: "Fits" }).every(m => m.match?.status === "can-run")).toBe(true);
  });

  test("distinguishes runtime context from model capacity and accepts coding as a task", () => {
    const screen = createScreen();
    screen.runtimeContext = 1024;
    screen.state.query = "qwen coding";
    screen.rows = visibleModels(catalog, screen.state);
    expect(screen.rows.length).toBeGreaterThan(0);
    expect(screen.rows.every(row => row.tasks.includes("code"))).toBe(true);
    expect(renderExplorer(screen, 120, 24).join("\n")).toContain("1K context (");
  });

  test("fits narrow terminals, the empty state, resizes and the actions overlay", () => {
    const screen = createScreen();
    for (const [width, height] of [[120, 35], [80, 24], [52, 14], [34, 8]] as const) {
      for (const mode of ["list", "help", "actions"] as const) {
        const lines = renderExplorer({ ...screen, mode }, width, height);
        expect(lines.length).toBe(height);
        for (const line of lines) expect(displayWidth(line)).toBeLessThanOrEqual(width);
      }
    }
    const empty = { ...screen, rows: [] };
    expect(renderExplorer(empty, 80, 24).join("\n")).toContain("No matches");
    expect(explorerKey(empty, "\r", false, 24)).toBeUndefined();
  });

  test("redraws only changed terminal rows", () => {
    expect(changedLines(["one"], ["one"])).toBe("");
    const delta = changedLines(["first", "second"], ["first", "updated"]);
    expect(delta).not.toContain("first");
    expect(delta).toContain("\x1b[2;1H");
    expect(delta).toContain("updated");
  });
});

test("bare runai accepts input before a pending update check and restores the terminal", async () => {
  using cli = cliFixture();
  cli.add("my-custom");
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch: req => new URL(req.url).pathname === "/health" ? new Response(null, { status: 404 }) : new Promise<Response>(() => {}),
  });
  const url = `http://127.0.0.1:${server.port}/latest`;
  let output = "";
  const child = Bun.spawn([process.execPath, import.meta.dir + "/../src/cli.ts"], {
    env: { ...cli.env, TERM: "xterm-256color", RUNAI_UPDATE_CHECK: "1", RUNAI_PORT: String(server.port), RUNAI_NPM_LATEST_URL: url, RUNAI_GITHUB_RELEASES_URL: url },
    terminal: { cols: 88, rows: 24, data(_, data) { output += data.toString(); } },
  });
  const until = async (needle: string) => {
    const deadline = performance.now() + 1500;
    while (!stripAnsi(output).includes(needle) && performance.now() < deadline) await Bun.sleep(10);
    expect(stripAnsi(output)).toContain(needle);
    output = "";
  };
  try {
    await until("Search models");
    child.terminal.write("\t");
    await until("Installed 1/1");
    child.terminal.write("\x0b");
    await until("Local API");
    child.terminal.write("\x0b");
    await until("Search models");
    child.terminal.write("\x1b");
    await until("\x1b[?1049l");
    expect(await child.exited).toBe(0);
  } finally {
    if (child.exitCode === null) child.kill();
    child.terminal.close();
    await server.stop(true);
  }
}, 8000);
