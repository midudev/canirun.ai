import { listInstalledModelOptions } from "../cli-utils";
import { ANSI, paint } from "../terminal";

export async function handleList(args: string[]): Promise<void> {
  const models = await listInstalledModelOptions();
  const totalBytes = models.reduce((sum, item) => sum + item.sizeBytes, 0);
  if (args.includes("--json")) {
    console.log(JSON.stringify({ models, totalBytes }, null, 2));
    return;
  }
  if (!models.length) {
    console.log("No installed models. Try `runai recommend` to find one for this machine.");
    return;
  }

  const width = Math.max(...models.map(model => model.id.length));
  const size = (n: number) => `${(n / 1024 ** 3).toFixed(2)} GiB`;
  for (const model of models) {
    const name = model.name.toLowerCase() === model.id ? "" : `  ${model.name}`;
    console.log(`${paint(model.id.padEnd(width), ANSI.cyan)}  ${size(model.sizeBytes).padStart(10)}${name}`);
  }
  console.log(`\n${models.length} installed · ${size(totalBytes)} total · runai chat <id>`);
}
