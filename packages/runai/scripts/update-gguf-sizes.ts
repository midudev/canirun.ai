// Maintainer task. Cache sizes only. The installer still resolves the current
// publisher revision and checks its LFS digest before accepting a file.
import { getRunaiSource, models, type AIModel } from "@canirun/models";
import { GgufFileType } from "node-llama-cpp";
import { resolveHfGGUFDownload } from "../src/install";

const sizes: Record<string, Record<string, number>> = {};
const queue = models.filter(m => getRunaiSource(m)?.kind === "huggingface" && !m.ggufDownload);

async function check(model: AIModel) {
  const repo = model.ggufRepo!;
  const variants: Record<string, number> = {};
  // NVIDIA's single-file 24GB release specifies IQ2_XXS in its GGUF header.
  const choices = model.id === "nemotron-3.5-bolt-74b-a9b" ? ["IQ2_XXS"] : model.quants.map(q => q.name);
  for (const quant of choices) {
    const file = await resolveHfGGUFDownload({ ...model, sourceUrl: model.url, quant });
    if (file.repo !== repo || !file.sizeBytes) throw new Error(`Unexpected metadata for ${model.id}`);
    if (quant === "IQ2_XXS") {
      const response = await fetch(file.url, { headers: { Range: "bytes=0-65535" }, signal: AbortSignal.timeout(15000) });
      if (response.status !== 206) {
        await response.body?.cancel();
        throw new Error("Cannot verify NVIDIA quantization");
      }
      const header = Buffer.from(await response.arrayBuffer());
      const offset = header.indexOf("general.file_type");
      if (offset < 0 || header.readUInt32LE(offset + "general.file_type".length + 4) !== GgufFileType.MOSTLY_IQ2_XXS) {
        throw new Error("Expected an IQ2_XXS GGUF");
      }
    } else if (!file.file.toUpperCase().endsWith(`-${quant}.GGUF`)) continue;
    variants[quant] = file.sizeBytes;
  }
  if (!Object.keys(variants).length) throw new Error(`No matching quantizations for ${repo}`);
  sizes[repo] = variants;
}

await Promise.all(Array.from({ length: 4 }, async () => {
  for (let model; (model = queue.shift());) await check(model);
}));
const sorted = Object.fromEntries(Object.keys(sizes).sort().map(key => [key, sizes[key]]));
await Bun.write(import.meta.dir + "/../src/gguf-sizes.json", JSON.stringify(sorted, null, 2) + "\n");
console.log(`Updated ${Object.keys(sizes).length} official repositories.`);
