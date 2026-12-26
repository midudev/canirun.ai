import type { CliHardwareInfo, RecommendedModel } from "./types";
import { INTELLIGENCE_INDEX_VERSION, type ModelEvidence } from "@canirun/models";
import { nativeMemoryBudgetGB } from "@canirun/compatibility";
import { ANSI, paint, truncateAnsi } from "./terminal";

function statusLabel(item: RecommendedModel): string {
  const labels = {
    "can-run": "Fits",
    "tight": "Tight fit",
    "can-run-slow": "Slow",
    "cannot-run": "Too large",
    "unknown": "Unknown",
  };
  return paint(`${labels[item.status]} · ${item.grade}`, item.status === "can-run" ? ANSI.green : ANSI.yellow);
}

function speedLabel(item: RecommendedModel): string {
  return item.expectedTokensPerSec == null ? "" : ` · ~${item.expectedTokensPerSec} tok/s`;
}

export function indexLabel(item: ModelEvidence, compact = false): string {
  const { intelligenceIndex: score, intelligenceIndexVersion: version } = item;
  if (score == null || !version) return compact ? "—" : "AA —";
  const previous = version !== INTELLIGENCE_INDEX_VERSION;
  return compact ? `${score}${previous ? "*" : ""}` : `AA ${score} · ${version}${previous ? " (historical)" : ""}`;
}

export function evidenceLabel(item: ModelEvidence): string {
  return `${indexLabel(item)} · Released ${item.releaseDate ?? "—"}`;
}

export function catalogOptionLabel(item: RecommendedModel, index: number): string {
  const installed = item.downloaded ? paint(" · installed", ANSI.green) : "";
  const title = `${index + 1}. ${paint(item.name, ANSI.bold)} ${paint(`[${item.quant}]`, ANSI.gray)}${installed}`;
  const stats = `${statusLabel(item)} · ${item.diskNeededGB} GiB disk · ~${item.memoryNeededGB} GB memory${speedLabel(item)}`;
  return `${title}\n   ${stats}\n   ${paint(item.id, ANSI.cyan)} · ${evidenceLabel(item)}`;
}

export function catalogSearchOption(item: RecommendedModel) {
  const columns = process.stdout.columns || 80;
  const label = truncateAnsi(`${item.name} [${item.quant}]`, Math.max(12, columns - 26));
  return {
    value: item.id,
    label,
    hint: `${item.downloaded ? "installed · " : ""}${item.diskNeededGB} GiB${speedLabel(item)} · ${evidenceLabel(item)}`,
  };
}

export function printHardware(hw: CliHardwareInfo): void {
  const budget = nativeMemoryBudgetGB(hw);
  const summary = [
    paint(hw.deviceName || hw.cpuName || "Unknown device", ANSI.cyan),
    hw.computeBackend?.toUpperCase(),
    budget && `${Number(budget.toFixed(1))} GB model budget`,
    hw.memoryBandwidth && `${hw.memoryBandwidth} GB/s`,
  ].filter(Boolean);
  console.log(summary.join(" · "));
}

export function printRecommendations(list: RecommendedModel[]): void {
  if (list.length === 0) {
    console.log("No matching models. Try fewer filters or `runai browse`.");
    return;
  }
  console.log(list.map(catalogOptionLabel).join("\n\n"));
  const first = list.find(m => m.status === "can-run") ?? list[0]!;
  if (first.status !== "cannot-run") {
    const action = first.downloaded ? `chat ${first.id}` : `run ${first.id} --quant ${first.quant}`;
    console.log(`\nTry: runai ${action}`);
  }
}
