import * as p from "@clack/prompts";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { RUNAI_DEFAULT_PORT, RUNAI_DAEMON_PID_FILE, RUNAI_DAEMON_LOG_FILE } from "../config";
import { getApiServerIdentity, isPortInUse, requireProtectedServer, stopApiServerOnPort } from "../process-manager";
import { preparePrivateFile } from "../private-files";
import { parseArgs } from "node:util";
import { portNumber } from "../args";

interface DaemonPidFile {
  pid: number;
  port: number;
}

export function parseDaemonPidFile(content: string): DaemonPidFile | null {
  try {
    const parsed = JSON.parse(content) as Partial<DaemonPidFile>;
    if (
      Number.isInteger(parsed.pid)
      && (parsed.pid ?? 0) > 0
      && Number.isInteger(parsed.port)
      && (parsed.port ?? 0) > 0
    ) {
      return { pid: parsed.pid!, port: parsed.port! };
    }
  } catch {
    // Fall through to the legacy plain PID format.
  }
  if (/^\d+$/.test(content.trim())) {
    const legacyPid = Number.parseInt(content.trim(), 10);
    if (Number.isInteger(legacyPid) && legacyPid > 0) {
      return { pid: legacyPid, port: RUNAI_DEFAULT_PORT };
    }
  }
  return null;
}

export async function handleDaemon(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { model: { type: "string", short: "m" }, port: { type: "string" } } });
  const port = portNumber(values.port);

  try {
    const { started } = await ensureDaemon(values.model, port);
    if (!started) p.log.info(`API server already running on port ${port}`);
    p.log.info(`API: http://127.0.0.1:${port}/v1 · Stop with runai stop`);
    p.log.info("Bearer key required. Use OPENAI_API_KEY=$(runai api-key) with your client.");
    if (started) p.log.info(`Logs: ${RUNAI_DAEMON_LOG_FILE}`);
  } catch (error) {
    p.log.error(error instanceof Error ? error.message : "Could not start API.");
    process.exitCode = 1;
  }
}

// A detached server resolves installed models by ID on each request. One
// server can serve every installation without eagerly loading any weights.
export async function ensureDaemon(modelArg: string | undefined, port = RUNAI_DEFAULT_PORT) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid API port.");
  const active = await getApiServerIdentity(port);
  if (active) {
    requireProtectedServer(active, port);
    return { ...active, started: false };
  }
  if (await isPortInUse(port)) {
    throw new Error(`Port ${port} is already in use. Set RUNAI_PORT to another port.`);
  }

  const cliPath = process.argv[1];
  if (!cliPath) throw new Error("Unable to resolve the installed runai entrypoint.");
  const childArgs = [process.execPath, cliPath, "serve"];
  if (modelArg) childArgs.push("--model", modelArg);
  childArgs.push("--port", String(port));

  preparePrivateFile(RUNAI_DAEMON_LOG_FILE);
  const proc = Bun.spawn(childArgs, {
    stdout: Bun.file(RUNAI_DAEMON_LOG_FILE),
    stderr: Bun.file(RUNAI_DAEMON_LOG_FILE),
    stdin: "ignore",
    detached: true,
  });

  const pid = proc.pid;
  try {
    const deadline = Date.now() + 4000;
    while (proc.exitCode === null && Date.now() < deadline) {
      await Bun.sleep(50);
      const identity = await getApiServerIdentity(port);
      if (identity?.pid !== pid) continue;
      requireProtectedServer(identity, port);
      preparePrivateFile(RUNAI_DAEMON_PID_FILE);
      await writeFile(RUNAI_DAEMON_PID_FILE, JSON.stringify({ pid, port }));
      proc.unref();
      return { ...identity, started: true };
    }
    throw new Error(`API failed to start. Check ${RUNAI_DAEMON_LOG_FILE}`);
  } catch (error) {
    if (proc.exitCode === null) proc.kill();
    throw error;
  }
}

export async function autoStartApi(path: string): Promise<boolean> {
  const mode = process.env.RUNAI_AUTO_SERVE;
  if (mode === "0" || (mode !== "1" && !(process.stdin.isTTY && process.stdout.isTTY))) return false;
  try {
    const { started } = await ensureDaemon(path);
    if (started) p.log.success(`Local API running at http://127.0.0.1:${RUNAI_DEFAULT_PORT}/v1 · Stop with runai stop`);
    return true;
  } catch (error) {
    p.log.warn(error instanceof Error ? error.message : "Local API unavailable.");
    return false;
  }
}

export async function handleStop(selectedPort?: number): Promise<void> {
  try {
    const pidContent = await readFile(RUNAI_DAEMON_PID_FILE, "utf-8");
    const daemon = parseDaemonPidFile(pidContent);

    if (selectedPort !== undefined && daemon?.port !== selectedPort) {
      if (await stopApiServerOnPort(selectedPort)) p.log.success("API stopped.");
      else p.log.warn("Could not verify or stop the runai server.");
      return;
    }
    if (!daemon) {
      p.log.error("Invalid PID file.");
      return;
    }

    const stopped = await stopApiServerOnPort(daemon.port, daemon.pid);
    if (stopped) {
      p.log.success(`Stopped runai daemon (PID ${daemon.pid})`);
      await unlink(RUNAI_DAEMON_PID_FILE).catch(() => {});
    } else {
      p.log.warn(
        `PID ${daemon.pid} is not the verified runai server on port ${daemon.port}; no process was stopped.`,
      );
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const stopped = await stopApiServerOnPort(selectedPort ?? RUNAI_DEFAULT_PORT);
    if (stopped) {
      p.log.success("Stopped runai process on default port.");
    } else {
      p.log.warn("No runai daemon found to stop.");
    }
  }
}
