// Network smoke test for maintainers. Only read the GGUF header, never the weights.
import { getRunaiSource, models } from "@canirun/models";
import { resolveCatalogDownload } from "../src/install";
import { publishedFiles } from "../src/published-gguf";

const queue = models.filter(getRunaiSource);
const count = queue.length;
let failures = 0;

async function checkNext() {
  while (true) {
    const model = queue.shift();
    if (!model) return;
    try {
      const options = publishedFiles(model);
      if (!options.length) throw new Error("Missing file metadata");
      const [file] = await Promise.all(options.map(({ quant }) =>
        resolveCatalogDownload({ ...model, sourceUrl: model.url, quant })));
      if (!file) throw new Error("No matching GGUF");
      const response = await fetch(file.url, {
        headers: { Range: "bytes=0-7" },
        signal: AbortSignal.timeout(15000),
      });
      if (response.status !== 206 || response.headers.get("content-range") !== `bytes 0-7/${file.sizeBytes}`) {
        await response.body?.cancel();
        throw new Error(`Unexpected range or size (HTTP ${response.status})`);
      }
      const header = Buffer.from(await response.arrayBuffer());
      if (header.length !== 8 || header.toString("utf8", 0, 4) !== "GGUF" || header.readUInt32LE(4) !== 3) {
        throw new Error("Expected GGUF v3");
      }
    } catch (error) {
      console.error(model.id, error instanceof Error ? error.message : String(error));
      failures++;
    }
  }
}

await Promise.all(Array.from({ length: 4 }, checkNext));
console.log(`${count - failures}/${count} advertised GGUF sources available`);
if (failures || !count) process.exitCode = 1;
