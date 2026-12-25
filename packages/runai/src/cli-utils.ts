import * as p from "@clack/prompts";
import { basename, resolve } from "node:path";
import { statSync } from "node:fs";
import { RUNAI_DEFAULT_MODEL } from "./config";
import { listInstalledModelPaths } from "./model-store";
import { getPromptOutput, usePromptLegend } from "./prompt-footer";

export interface InstalledModelOption {
  id: string;
  name: string;
  path: string;
  sizeBytes: number;
  sourceFile?: string;
}

export interface PromptNavigationOptions {
  allowBackOnCancel?: boolean;
  onboarding?: boolean;
}

export type ChatOutcome = "back" | "exit";

export function getArgValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const next = args[index + 1];
  if (!next || next.startsWith("--")) return undefined;
  return next;
}

export function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

export function positionalArgs(args: string[], flagsWithValues: string[]): string[] {
  const needsValue = new Set(flagsWithValues);
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    if (token.startsWith("--")) {
      if (needsValue.has(token)) i += 1;
      continue;
    }
    out.push(token);
  }
  return out;
}

export function parseInstallTokens(input: string): string[] {
  return input
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

export function stripGguf(fileName: string): string {
  return fileName.replace(/\.gguf$/i, "");
}

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function countGeneratedTokens(
  thinking: string,
  answer: string,
  engineTokens = 0,
): number {
  return Math.max(engineTokens, estimateTokens(thinking) + estimateTokens(answer));
}

export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

export function normalizeModelId(value: string): string {
  return stripGguf(basename(value)).trim().toLowerCase();
}

export function isLikelyProjectorModel(filePath: string): boolean {
  const normalized = basename(filePath).toLowerCase();
  const blockedTokens = ["mmproj", "clip", "projector", "vision"];
  return blockedTokens.some((token) => normalized.includes(token));
}

export async function listInstalledModelOptions(): Promise<InstalledModelOption[]> {
  const { listInstalledModels, removeInstalledModelById, upsertInstalledModel } = await import("./db");
  const diskModels = await listInstalledModelPaths();
  const options: InstalledModelOption[] = [];
  const paths = new Set<string>();
  const ids = new Set<string>();
  for (const record of listInstalledModels()) {
    const stat = statSync(record.path, { throwIfNoEntry: false });
    if (!stat?.isFile()) {
      removeInstalledModelById(record.id);
      continue;
    }
    paths.add(resolve(record.path));
    ids.add(record.id);
    options.push({ id: record.id, name: record.name, path: record.path, sizeBytes: stat.size, sourceFile: record.sourceFile ?? undefined });
  }

  // Also discover files copied into a directory that already has registered models.
  for (const path of diskModels) {
    const id = normalizeModelId(path);
    if (!id || ids.has(id) || paths.has(resolve(path))) continue;
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    const name = stripGguf(basename(path));
    upsertInstalledModel({ id, name, path });
    ids.add(id);
    options.push({ id, name, path, sizeBytes: stat.size });
  }
  return options;
}

export async function resolveInstalledPath(value: string): Promise<string> {
  if (value.includes("/") || (/\.gguf$/i.test(value) && statSync(value, { throwIfNoEntry: false })?.isFile())) {
    if (!statSync(value, { throwIfNoEntry: false })?.isFile()) throw new Error(`Model file not found: ${value}`);
    return resolve(value);
  }
  const id = normalizeModelId(value);
  const { getInstalledModelById, isModelFilePresent } = await import("./db");
  const record = getInstalledModelById(id);
  if (record && isModelFilePresent(record.path)) return resolve(record.path);
  const installed = await listInstalledModelOptions();
  const exact = installed.find(item => item.id === id || item.name.toLowerCase() === id);
  if (exact) return resolve(exact.path);
  const matches = installed.filter(item => id && item.id.startsWith(id));
  if (matches.length === 1) return resolve(matches[0]!.path);
  if (matches.length > 1) throw new Error(`Several models match "${value}": ${matches.map(m => m.id).join(", ")}. Use the exact ID.`);
  throw new Error(`Model "${value}" is not installed. Run \`runai list\` or install it with \`runai pull <model>\`.`);
}

export async function resolveChatModel(args: string[], message = "Choose a model for chat"): Promise<string | null> {
  const named = getArgValue(args, "--model");
  if (args.includes("--model") && !named) throw new Error("--model requires an installed ID or file path.");
  const explicit = named || positionalArgs(args, ["--port", "--rounds", "--max-tokens"]).join(" ") || RUNAI_DEFAULT_MODEL;
  if (explicit) return resolveInstalledPath(explicit);
  const installed = await listInstalledModelOptions();
  if (installed.length === 0) {
    throw new Error("No installed models found. Install one first with `runai recommend` or `runai pull`.");
  }
  if (installed.length === 1) return installed[0]!.path;
  if (!process.stdin.isTTY || !process.stdout.isTTY || args.includes("--json")) {
    throw new Error(`Choose a model with --model <id>: ${installed.map(m => m.id).join(", ")}`);
  }

  usePromptLegend("list");
  const selected = await p.select({
    message,
    output: getPromptOutput(),
    options: installed.map((item) => ({
      value: item.path,
      label: `${item.name} (${item.id})`,
      hint: item.path,
    })),
  });
  if (p.isCancel(selected)) return null;
  return selected;
}

export async function resolveServeModel(args: string[]): Promise<string | undefined> {
  const explicit = getArgValue(args, "--model") || RUNAI_DEFAULT_MODEL;
  if (explicit) return resolveInstalledPath(explicit);

  const installed = await listInstalledModelOptions();
  if (installed.length === 0) return undefined;
  if (!process.stdin.isTTY || installed.length === 1) return installed[0]!.path;

  usePromptLegend("list");
  const selected = await p.select({
    message: "Choose installed model for API server",
    output: getPromptOutput(),
    options: installed.map((item) => ({
      value: item.path,
      label: `${item.name} (${item.id})`,
      hint: item.path,
    })),
  });
  if (p.isCancel(selected)) return undefined;
  return selected;
}
