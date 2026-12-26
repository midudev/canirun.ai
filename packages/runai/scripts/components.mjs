import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const json = url => JSON.parse(readFileSync(url, "utf8"));
const sha256 = url => createHash("sha256").update(readFileSync(url)).digest("hex");
const cli = json(new URL("package.json", root));
const native = json(new URL("native.json", root));
const runtime = new URL("out/npm/dist/runtime/", root);
const cpp = json(new URL("package.json", runtime));
const builds = new URL("llama/localBuilds/", runtime);
const binaries = {};
if (cpp.version !== cli.dependencies["node-llama-cpp"]) throw new Error("Unexpected native binding version");
for (const name of readdirSync(builds).sort()) {
  const dir = new URL(name + "/Release/", builds);
  const metadata = json(new URL("_nlcBuildMetadata.json", dir));
  const digest = sha256(new URL("llama-addon.node", dir));
  if (metadata.sha256 !== digest || metadata.buildOptions.llamaCpp.release !== native.release ||
      !metadata.buildId.endsWith("/portable")) throw new Error("Unexpected native build: " + name);
  binaries[name] = { sha256: digest };
}
for (const name of ["linux-x64", "linux-x64-vulkan", "linux-arm64", "mac-arm64-metal", "mac-x64"]) {
  if (!binaries[name]) throw new Error("Missing native build: " + name);
}
console.log(JSON.stringify({
  version: cli.version,
  revision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  lockfileSha256: sha256(new URL("../../pnpm-lock.yaml", root)),
  bun: cli.engines.bun,
  packageManager: cli.packageManager,
  nodeLlamaCpp: cpp.version,
  llamaCpp: native,
  binaries,
}, null, 2));
