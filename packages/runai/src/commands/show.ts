import * as p from "@clack/prompts";
import { getModelEvidence, models } from "@canirun/models";
import { indexLabel } from "../output";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import { listInstalledModels } from "../db";
import { getModelInfo } from "../llamacpp";
import { ANSI, paint } from "../terminal";
import { hasFlag, resolveChatModel, stripGguf } from "../cli-utils";

export async function handleShow(args: string[]): Promise<void> {
  const asJson = hasFlag(args, "--json");
  const modelPath = await resolveChatModel(args, "Choose a model to inspect");
  if (!modelPath) return;
  const dbRecord = listInstalledModels().find(item => item.path === modelPath);
  const modelId = dbRecord?.id ?? stripGguf(basename(modelPath));
  const fileStats = await stat(modelPath);
  const fileSizeGB = Math.round((fileStats.size / (1024 ** 3)) * 100) / 100;
  const info = await getModelInfo(modelPath);
  const evidence = getModelEvidence(models.find(model => model.id === modelId));

  const data = {
    id: modelId,
    ...evidence,
    path: modelPath,
    architecture: info.architecture,
    contextLength: info.contextLength,
    quantization: info.quantization,
    name: info.name,
    fileSizeGB,
    fileSizeBytes: fileStats.size,
    source: dbRecord?.sourceRepo ?? null,
    installedAt: dbRecord?.installedAt ?? null,
  };

  if (asJson) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  p.intro(`runai show — ${modelId}`);
  p.log.message([
    `${paint("Name", ANSI.gray, true)}          ${info.name || modelId}`,
    evidence.releaseDate ? `${paint("Released", ANSI.gray, true)}      ${evidence.releaseDate}` : "",
    evidence.intelligenceIndexUrl ? `${paint("Intelligence", ANSI.gray, true)}  ${indexLabel(evidence)} · ${evidence.intelligenceIndexUrl}` : "",
    `${paint("Architecture", ANSI.gray, true)}  ${info.architecture || "unknown"}`,
    `${paint("Quantization", ANSI.gray, true)}  ${info.quantization || "unknown"}`,
    `${paint("Context", ANSI.gray, true)}       ${info.contextLength ? `${info.contextLength.toLocaleString()} tokens` : "unknown"}`,
    `${paint("File size", ANSI.gray, true)}     ${fileSizeGB} GiB (${fileStats.size.toLocaleString()} bytes)`,
    `${paint("Path", ANSI.gray, true)}          ${modelPath}`,
    dbRecord?.sourceRepo ? `${paint("Source", ANSI.gray, true)}        ${dbRecord.sourceRepo}` : "",
    dbRecord?.installedAt ? `${paint("Installed", ANSI.gray, true)}     ${new Date(dbRecord.installedAt).toLocaleDateString()}` : "",
  ].filter(Boolean).join("\n"), { symbol: "◇" });
  p.outro("Done.");
}
