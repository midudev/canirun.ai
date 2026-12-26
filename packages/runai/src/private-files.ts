import { closeSync, constants, fchmodSync, fstatSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const noFollow = constants.O_NOFOLLOW | constants.O_NONBLOCK;

function restrict(path: string, directory: boolean, create: boolean) {
  const flags = directory ? constants.O_RDONLY | constants.O_DIRECTORY
    : create ? constants.O_WRONLY | constants.O_CREAT : constants.O_RDONLY;
  const mode = directory ? 0o700 : 0o600;
  let fd: number;
  try {
    fd = openSync(path, flags | noFollow, mode);
  } catch (error) {
    if (!create && (error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  try {
    const stat = fstatSync(fd);
    if (stat.uid !== process.getuid?.() || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) {
      throw new Error(`Expected private runai state owned by the current user at ${path}`);
    }
    if ((stat.mode & 0o7777) !== mode) fchmodSync(fd, mode);
  } finally {
    closeSync(fd);
  }
}

// Only migrate the two directories that belong to runai. Custom paths may be shared.
export function ensureStateDirectory(path: string) {
  const home = join(homedir(), ".runai");
  const target = resolve(path);
  if (target === home || target === join(home, "models")) {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    restrict(home, true, true);
    if (target === home) return;
    mkdirSync(target, { recursive: true, mode: 0o700 });
    restrict(target, true, true);
    return;
  }
  mkdirSync(path, { recursive: true, mode: 0o700 });
}

// Restrict only runai's own files. A caller may use a shared parent directory.
export function preparePrivateFile(path: string) {
  ensureStateDirectory(dirname(path));
  restrict(path, false, true);
}

// Check sidecars before SQLite opens them. Don't create empty WAL or SHM files.
export function preparePrivateDatabase(path: string) {
  preparePrivateFile(path);
  for (const suffix of ["-wal", "-shm", "-journal"]) restrict(path + suffix, false, false);
}

// Signed URLs may include credentials that expire long before a model is removed.
export function publicSourceUrl(value?: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin + url.pathname;
  } catch {
    return null;
  }
}
