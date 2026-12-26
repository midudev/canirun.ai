import { existsSync, statSync } from "node:fs";
import { preparePrivateDatabase, publicSourceUrl } from "./private-files";
import { Database, type Statement } from "bun:sqlite";
import { RUNAI_CONTEXT_SIZE, RUNAI_DB_PATH } from "./config";
import type { CliHardwareInfo } from "./types";

export interface InstalledModelRecord {
  id: string;
  name: string;
  path: string;
  sourceUrl: string | null;
  sourceRepo: string | null;
  sourceFile: string | null;
  installedAt: string;
}

interface RawRow {
  id: string;
  name: string;
  path: string;
  source_url: string | null;
  source_repo: string | null;
  source_file: string | null;
  installed_at: string;
}

function mapRow(row: RawRow): InstalledModelRecord {
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    sourceUrl: publicSourceUrl(row.source_url),
    sourceRepo: row.source_repo,
    sourceFile: row.source_file,
    installedAt: row.installed_at,
  };
}

let dbInstance: Database | null = null;
let dbInitialized = false;

let _stmtUpsert: Statement | null = null;
let _stmtDeleteByPath: Statement | null = null;
let _stmtDeleteById: Statement | null = null;
let _stmtListAll: Statement | null = null;
let _stmtGetById: Statement | null = null;

function getDb(): Database {
  if (dbInstance) return dbInstance;
  preparePrivateDatabase(RUNAI_DB_PATH);
  dbInstance = new Database(RUNAI_DB_PATH);
  dbInstance.exec("PRAGMA journal_mode = WAL;");
  if (!dbInitialized) {
    dbInstance.exec(`
      CREATE TABLE IF NOT EXISTS installed_models (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        source_url TEXT,
        source_repo TEXT,
        source_file TEXT,
        installed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_installed_models_installed_at
        ON installed_models(installed_at DESC);
      CREATE TABLE IF NOT EXISTS model_benchmarks (
        path TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL,
        speed REAL NOT NULL
      );
    `);
    // Clear legacy signed download parameters once on upgrade.
    if (dbInstance.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version === 0) {
      const rows = dbInstance.query<{ id: string; source_url: string }, []>(
        "SELECT id, source_url FROM installed_models WHERE source_url IS NOT NULL",
      ).all();
      dbInstance.transaction(() => {
        for (const row of rows) {
          const clean = publicSourceUrl(row.source_url);
          if (clean !== row.source_url) dbInstance!.run("UPDATE installed_models SET source_url = ? WHERE id = ?", [clean, row.id]);
        }
        dbInstance!.exec("PRAGMA user_version = 1;");
      })();
    }
    dbInitialized = true;
  }
  return dbInstance;
}

function stmtUpsert(): Statement {
  if (!_stmtUpsert) {
    _stmtUpsert = getDb().prepare(`
      INSERT INTO installed_models (id, name, path, source_url, source_repo, source_file, installed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name, path = excluded.path,
        source_url = excluded.source_url, source_repo = excluded.source_repo,
        source_file = excluded.source_file, installed_at = excluded.installed_at
    `);
  }
  return _stmtUpsert;
}

function stmtDeleteByPath(): Statement {
  if (!_stmtDeleteByPath) _stmtDeleteByPath = getDb().prepare("DELETE FROM installed_models WHERE path = ?");
  return _stmtDeleteByPath;
}

function stmtDeleteById(): Statement {
  if (!_stmtDeleteById) _stmtDeleteById = getDb().prepare("DELETE FROM installed_models WHERE id = ?");
  return _stmtDeleteById;
}

function stmtListAll(): Statement {
  if (!_stmtListAll) {
    _stmtListAll = getDb().prepare(`
      SELECT id, name, path, source_url, source_repo, source_file, installed_at
      FROM installed_models ORDER BY installed_at DESC
    `);
  }
  return _stmtListAll;
}

function stmtGetById(): Statement {
  if (!_stmtGetById) {
    _stmtGetById = getDb().prepare(`
      SELECT id, name, path, source_url, source_repo, source_file, installed_at
      FROM installed_models WHERE id = ? LIMIT 1
    `);
  }
  return _stmtGetById;
}

function invalidateStatements(): void {
  _stmtUpsert = null;
  _stmtDeleteByPath = null;
  _stmtDeleteById = null;
  _stmtListAll = null;
  _stmtGetById = null;
}

export function closeDb(): void {
  invalidateStatements();
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    dbInitialized = false;
  }
}

export function upsertInstalledModel(input: {
  id: string;
  name: string;
  path: string;
  sourceUrl?: string | null;
  sourceRepo?: string | null;
  sourceFile?: string | null;
}): void {
  stmtUpsert().run(
    input.id,
    input.name,
    input.path,
    publicSourceUrl(input.sourceUrl),
    input.sourceRepo ?? null,
    input.sourceFile ?? null,
    new Date().toISOString(),
  );
}

export function removeInstalledModelByPath(path: string): void {
  stmtDeleteByPath().run(path);
}

export function removeInstalledModelById(id: string): void {
  stmtDeleteById().run(id);
}

export function listInstalledModels(): InstalledModelRecord[] {
  const rows = stmtListAll().all() as RawRow[];
  return rows.map(mapRow);
}

export function getInstalledModelById(id: string): InstalledModelRecord | null {
  const row = stmtGetById().get(id) as RawRow | null;
  if (!row) return null;
  return mapRow(row);
}

export function isModelFilePresent(path: string): boolean {
  return existsSync(path);
}

function benchmarkKey(path: string, hw: CliHardwareInfo, contextSize: number): string | undefined {
  const file = statSync(path, { throwIfNoEntry: false });
  if (!file?.isFile()) return;
  return JSON.stringify([file.size, file.mtimeMs, hw.cpuName, hw.gpuRenderer, hw.computeBackend, contextSize]);
}

export function saveBenchmark(path: string, hw: CliHardwareInfo, speed: number, contextSize = RUNAI_CONTEXT_SIZE) {
  const key = benchmarkKey(path, hw, contextSize);
  if (key && Number.isFinite(speed) && speed > 0) {
    getDb().run("INSERT OR REPLACE INTO model_benchmarks VALUES (?, ?, ?)", [path, key, speed]);
  }
}

export function measuredSpeeds(hw: CliHardwareInfo, files: { path: string }[], contextSize = RUNAI_CONTEXT_SIZE) {
  const speeds = new Map<string, number>();
  const lookup = getDb().query<{ fingerprint: string; speed: number }, [string]>(
    "SELECT fingerprint, speed FROM model_benchmarks WHERE path = ?",
  );
  for (const file of files) {
    const result = lookup.get(file.path);
    if (result && result.fingerprint === benchmarkKey(file.path, hw, contextSize)) speeds.set(file.path, result.speed);
  }
  return speeds;
}
