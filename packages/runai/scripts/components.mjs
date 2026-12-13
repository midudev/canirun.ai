import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const binding = new URL("node_modules/node-llama-cpp/", root);
const json = url => JSON.parse(readFileSync(url, "utf8"));
const sha256 = url => createHash("sha256").update(readFileSync(url)).digest("hex");
const cli = json(new URL("package.json", root));
const cpp = json(new URL("package.json", binding));
const source = json(new URL("llama/llama.cpp.info.json", binding));
const patches = new URL("llama/patches/", binding);
const bundle = new URL("llama/gitRelease.bundle", binding);
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

if (cpp.version !== cli.dependencies["node-llama-cpp"]) throw new Error("Unexpected native binding version");
console.log(JSON.stringify({
  version: cli.version,
  revision: git("rev-parse", "HEAD"),
  lockfileSha256: sha256(new URL("../../pnpm-lock.yaml", root)),
  bun: cli.engines.bun,
  packageManager: cli.packageManager,
  nodeLlamaCpp: cpp.version,
  platformPackages: Object.fromEntries(Object.entries(cpp.optionalDependencies)
    .filter(([name]) => name.startsWith("@node-llama-cpp/"))),
  llamaCpp: {
    repository: source.llamaCppGithubRepo,
    release: source.tag,
    bundledCommit: git("bundle", "list-heads", fileURLToPath(bundle), "HEAD").split(" ")[0],
    sourceBundleSha256: sha256(bundle),
    patches: readdirSync(patches).sort().filter(file => file.endsWith(".diff"))
      .map(file => ({ file, sha256: sha256(new URL(file, patches)) })),
  },
}, null, 2));
