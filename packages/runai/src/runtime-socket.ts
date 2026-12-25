import { lstatSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { RUNAI_HOME_DIR } from "./config";

// Only this user's CLI may manage the runtime. Never send a prompt or key to
// the TCP port used for discovery, even if it returns a plausible /health.
export function runtimeSocket(port: number, pid: number, create = false): string {
  const dir = resolve(RUNAI_HOME_DIR, "ipc");
  const path = resolve(dir, `${port}-${pid}.sock`);
  if (Buffer.byteLength(path) >= 104) throw new Error("RUNAI_HOME_DIR is too long for a local socket.");
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) {
    throw new Error(`Expected a private runtime directory at ${dir}. Restart the API with this version of runai.`);
  }
  if (!create) {
    const socket = lstatSync(path, { throwIfNoEntry: false });
    if (!socket?.isSocket() || socket.uid !== stat.uid) {
      throw new Error(`Local runtime unavailable on port ${port}. Restart it with this version of runai.`);
    }
  }
  return path;
}

export interface RuntimeStatus {
  port: number;
  pid: number;
  model: string | null;
  path: string | null;
  defaultPath: string;
  memory: { rss: number; heapUsed: number } | null;
  contextSize: number;
  maxTokens: number;
  keepAliveSeconds: number;
  activeRequests: number;
  queuedRequests: number;
}
