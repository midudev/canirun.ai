// Assemble the public distribution separately from the source installer.
// Keep the upstream loader's relative paths and ship only our checked native builds.
import { cpSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, resolve } from "node:path";
import manifest from "../package.json";
import native from "../native.json";

const root = resolve(import.meta.dir, "..");
const output = join(root, "out/npm");
const upstream = realpathSync(join(root, "node_modules/node-llama-cpp"));
const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const writeJson = (file: string, value: unknown) =>
  writeFileSync(join(output, file), JSON.stringify(value, null, 2) + "\n");
const binding = json(join(upstream, "package.json"));
if (binding.version !== manifest.dependencies["node-llama-cpp"] || binding.license !== "MIT" ||
    binding.exports["."].import !== "./dist/index.js") {
  throw new Error("Review the node-llama-cpp runtime layout and license before packaging.");
}

rmSync(output, { recursive: true, force: true });
mkdirSync(join(output, "dist/runtime/llama"), { recursive: true });
for (const file of ["README.md", "bin/runai"]) cpSync(join(root, file), join(output, file));
const runtime = join(output, "dist/runtime");
for (const file of ["LICENSE", "llama/grammars"]) {
  cpSync(join(upstream, file), join(runtime, file), { recursive: true });
}
cpSync(join(root, "third-party/llama.cpp-LICENSE"), join(runtime, "llama/LICENSE"));
writeJson("dist/runtime/llama/llama.cpp.info.json", { tag: native.release, llamaCppGithubRepo: native.repository });
writeJson("dist/runtime/llama/binariesGithubRelease.json", { release: native.release });
const builds = join(root, "out/native");
const targets = readdirSync(builds).sort();
if (!targets.length) throw new Error("Build the pinned native runtime before packaging");
for (const target of targets) {
  if (!/^(?:mac-(?:x64|arm64-metal)|linux-(?:x64|arm64)(?:-cuda|-vulkan)?)$/.test(target)) {
    throw new Error(`Unexpected native target: ${target}`);
  }
  const dir = join(builds, target);
  const metadata = json(join(dir, "Release/_nlcBuildMetadata.json"));
  const options = metadata.buildOptions;
  const sha256 = new Bun.CryptoHasher("sha256").update(readFileSync(join(dir, "Release/llama-addon.node"))).digest("hex");
  if (metadata.sha256 !== sha256 || !metadata.buildId.startsWith(`${binding.version}/${native.commit}/`) ||
      options.llamaCpp.repo !== native.repository || options.llamaCpp.release !== native.release ||
      [options.platform, options.arch, options.gpu].filter(Boolean).join("-") !== target) {
    throw new Error(`Invalid native build for ${target}`);
  }
  for (const file of ["buildDone.status", "Release/llama-addon.node", "Release/_nlcBuildMetadata.json", "Release/LICENSE-llama.cpp"]) {
    cpSync(join(dir, file), join(runtime, "llama/localBuilds", target, file));
  }
}
writeJson("dist/runtime/package.json", {
  name: binding.name, version: binding.version, type: "module", license: binding.license,
});
const entry = `
export { LlamaChatSession } from "./dist/evaluator/LlamaChatSession/LlamaChatSession.js";
export { LlamaLogLevel } from "./dist/bindings/types.js";
export { readGgufFileInfo } from "./dist/gguf/readGgufFileInfo.js";
export { GgufFileType } from "./dist/gguf/types/GgufMetadataTypes.js";
export { getLlama } from "./dist/bindings/getLlama.js";
`;
writeFileSync(join(runtime, "index.js"), entry);

// Preserve import.meta.url and the independent binary tester. Copy only reachable
// JS files, without upstream CLI, downloader, CMake toolchain or postinstall scripts.
const scanner = new Bun.Transpiler({ loader: "js" });
const visited = new Set<string>();
const runtimeDeps = new Set<string>();
function collect(source: string, dir: string) {
  for (const { path } of scanner.scanImports(source)) {
    if (path.startsWith(".")) {
      const file = join(dir, path);
      if (!file.startsWith("dist/") || !file.endsWith(".js")) throw new Error(`Unexpected runtime file: ${file}`);
      if (visited.has(file)) continue;
      visited.add(file);
      cpSync(join(upstream, file), join(runtime, file));
      collect(readFileSync(join(upstream, file), "utf8"), dirname(file));
    } else if (!path.startsWith("node:") && !isBuiltin(path) && path !== "electron" && !Object.hasOwn(binding.optionalDependencies, path)) {
      const name = path.split("/").slice(0, path.startsWith("@") ? 2 : 1).join("/");
      if (!Object.hasOwn(binding.dependencies, name)) throw new Error(`Unknown runtime dependency: ${path}`);
      runtimeDeps.add(name);
    }
  }
}
collect(entry, ".");
const dependencies: Record<string, string> = {};
for (const name of [...runtimeDeps].sort()) {
  const installed = json(join(dirname(upstream), name, "package.json"));
  if (installed.name !== name || !Bun.semver.satisfies(installed.version, binding.dependencies[name])) {
    throw new Error(`Unexpected runtime dependency: ${name}`);
  }
  dependencies[name] = installed.version;
}
const external = ["@clack/prompts", "fast-string-width"] as const;
for (const name of external) dependencies[name] = manifest.dependencies[name];

const result = await Bun.build({
  entrypoints: [join(root, "src/cli.ts")],
  target: "bun",
  outdir: join(output, "dist"),
  external: [...external],
  plugins: [{
    name: "prebuilt-llama",
    setup(builder) {
      builder.onResolve({ filter: /^node-llama-cpp$/ }, () => ({ path: "./runtime/index.js", external: true }));
    },
  }],
});
if (!result.success) throw new AggregateError(result.logs, "Failed to package runai");
const { version, description, bin, engines, homepage, repository, bugs, keywords, publishConfig } = manifest;
writeJson("package.json", {
  name: manifest.npmName, version, description, type: "module",
  bin: { ...bin, "run-ai": bin.runai },
  engines, homepage, repository, bugs, keywords, publishConfig,
  dependencies,
});
