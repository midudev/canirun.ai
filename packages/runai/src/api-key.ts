import { randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RUNAI_HOME_DIR } from "./config";
import { ensureStateDirectory } from "./private-files";

export function validateApiKey(key: string): string {
  if (typeof key !== "string" || !/^[!-~]{16,512}$/.test(key)) {
    throw new Error("RUNAI_API_KEY must contain 16–512 printable ASCII characters without spaces.");
  }
  return key;
}

// Only the server creates a key. Clients must never replace a missing or invalid secret.
export function localApiKey(create = false): string {
  if (process.env.RUNAI_API_KEY !== undefined) return validateApiKey(process.env.RUNAI_API_KEY);
  if (create) ensureStateDirectory(RUNAI_HOME_DIR);
  const home = lstatSync(RUNAI_HOME_DIR, { throwIfNoEntry: false });
  if (!home) throw new Error("Start the API with `runai serve` before reading its key.");
  if (!home.isDirectory() || home.uid !== process.getuid?.() || (home.mode & 0o022)) {
    throw new Error("Use a private RUNAI_HOME_DIR or set RUNAI_API_KEY explicitly.");
  }

  const path = join(RUNAI_HOME_DIR, "api-key");
  const flags = constants.O_NOFOLLOW | constants.O_NONBLOCK;
  if (create) {
    try {
      const fd = openSync(path, flags | constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
      try {
        const key = randomBytes(32).toString("hex");
        writeFileSync(fd, key + "\n");
        return key;
      } finally {
        closeSync(fd);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }

  let fd: number;
  try {
    fd = openSync(path, flags | constants.O_RDONLY);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new Error("No local API key. Start `runai serve` or set the server's RUNAI_API_KEY.", { cause: error });
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== home.uid || stat.nlink !== 1 || (stat.mode & 0o7777) !== 0o600 ||
        stat.size !== 65) throw new Error("Expected a private runai API key file (0600).");
    const value = readFileSync(fd, "utf8");
    if (!/^[a-f0-9]{64}\n$/.test(value)) throw new Error("Invalid local API key file.");
    return value.slice(0, -1);
  } finally {
    closeSync(fd);
  }
}

export function printApiKey(args: string[]) {
  if (args.length && (args.length !== 1 || args[0] !== "--header")) {
    throw new Error("Usage: runai api-key [--header]");
  }
  if (process.stdout.isTTY) {
    throw new Error("Pipe `runai api-key` to your client or use OPENAI_API_KEY=$(runai api-key).");
  }
  const key = localApiKey();
  console.log(args.length ? `Authorization: Bearer ${key}` : key);
}
