import { evaluateModel, type HardwareInfo } from "@canirun/compatibility";

export function macBudget(a: HardwareInfo, b: HardwareInfo) {
  if (!a.isAppleSilicon || !b.isAppleSilicon || a.isMobile || b.isMobile) return null;
  const left = a.totalUsableRAM;
  const right = b.totalUsableRAM;
  if (!left || !right || left <= 0 || right <= 0 || !Number.isFinite(left + right)) return null;
  // Same OS allowance as the individual Mac fit check. No assumption about link bandwidth.
  return (left + right) * 0.75;
}

export function fitLabel(gb: number, hw: HardwareInfo) {
  const status = evaluateModel(gb, hw);
  return { "can-run": "Fits", tight: "Tight", "can-run-slow": "CPU offload", "cannot-run": "Too large", unknown: "Unknown" }[status];
}

export function parseHubRepo(value: string) {
  const id = value.trim().replace(/^https:\/\/huggingface\.co\//i, "").replace(/\/$/, "");
  if (!/^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(id) || id.length > 200 || id.includes("..")) {
    throw new Error("Enter a Hugging Face model URL or owner/model.");
  }
  return id;
}

interface HubMetadata {
  safetensors?: { total?: number };
  gguf?: { total?: number };
  siblings?: { rfilename: string; size?: number }[];
}

export function modelEstimates(data: HubMetadata) {
  const choices: { label: string; gb: number }[] = [];
  const params = data.safetensors?.total ?? data.gguf?.total;
  // Same Q4 approximation as the catalog. Ignore split GGUF shards and projection files.
  if (params && Number.isSafeInteger(params) && params > 0) {
    choices.push({ label: "Q4 estimate", gb: Math.round((params * 0.5 * 1.1 / 1024 ** 3 + 0.5) * 10) / 10 });
  }
  for (const { rfilename, size } of data.siblings ?? []) {
    if (!size || !Number.isSafeInteger(size) || size <= 0 || !/\.gguf$/i.test(rfilename)) continue;
    if (/mmproj|\d+-of-\d+\.gguf$/i.test(rfilename)) continue;
    choices.push({ label: rfilename, gb: Math.ceil((size / 1024 ** 3 + 0.5) * 10) / 10 });
  }
  return choices;
}
