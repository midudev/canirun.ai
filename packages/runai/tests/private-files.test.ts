import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, test } from "bun:test";
import { preparePrivateDatabase, preparePrivateFile, publicSourceUrl } from "../src/private-files";
import { cliFixture } from "./cli-fixture";

test("upgrades default directories without changing shared parents or following links", () => {
  using cli = cliFixture();
  const home = join(cli.home, ".runai");
  const models = join(home, "models");
  mkdirSync(models, { recursive: true });
  for (const dir of [home, models, cli.models]) chmodSync(dir, 0o755);
  const ensure = (path: string) => Bun.spawnSync([process.execPath, "-e",
    'import { ensureStateDirectory } from "./src/private-files"; ensureStateDirectory(process.argv[1])', path,
  ], { cwd: join(import.meta.dir, ".."), env: { ...cli.env, HOME: cli.home } });
  expect(ensure(models).exitCode).toBe(0);
  expect(ensure(cli.models).exitCode).toBe(0);
  for (const dir of [home, models]) expect(statSync(dir).mode & 0o777).toBe(0o700);
  expect(statSync(cli.models).mode & 0o777).toBe(0o755);
  rmSync(models, { recursive: true });
  symlinkSync(cli.models, models);
  expect(ensure(models).exitCode).not.toBe(0);
  expect(statSync(cli.models).mode & 0o777).toBe(0o755);
});

test("restricts existing database sidecars without creating them or changing linked files", () => {
  using cli = cliFixture();
  const db = cli.env.RUNAI_DB_PATH;
  for (const file of [db, db + "-wal", db + "-shm"]) {
    writeFileSync(file, "existing");
    chmodSync(file, 0o644);
  }
  preparePrivateDatabase(db);
  for (const file of [db, db + "-wal", db + "-shm"]) {
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(file).size).toBe(8);
  }
  expect(existsSync(db + "-journal")).toBe(false);
  const other = join(cli.home, "other");
  writeFileSync(other, "unrelated");
  chmodSync(other, 0o644);
  linkSync(other, db + "-journal");
  expect(() => preparePrivateDatabase(db)).toThrow();
  expect(statSync(other).mode & 0o777).toBe(0o644);
});

test("keeps app data private without modifying shared directories or following links", () => {
  const root = mkdtempSync(join(tmpdir(), "runai-private-"));
  try {
    const file = join(root, "state", "runai.log");
    const link = join(root, "link");
    preparePrivateFile(file);
    expect(statSync(join(root, "state")).mode & 0o777).toBe(0o700);
    writeFileSync(file, "existing");
    chmodSync(file, 0o644);
    symlinkSync(file, link);
    expect(() => preparePrivateFile(link)).toThrow();
    expect(statSync(file).mode & 0o777).toBe(0o644);
    preparePrivateFile(file);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(file).size).toBe(8);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("only records the public part of a download URL", () => {
  expect(publicSourceUrl("https://user:pass@example.org/file.gguf?example=true#fragment")).toBe("https://example.org/file.gguf");
  expect(publicSourceUrl("invalid")).toBeNull();
});
