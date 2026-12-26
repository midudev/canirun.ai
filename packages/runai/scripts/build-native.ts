// Build the binding against the reviewed upstream tree, never its bundled gitRelease.bundle.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import native from "../native.json";
import manifest from "../package.json";

const root = resolve(import.meta.dir, "..");
const binding = dirname(dirname(fileURLToPath(import.meta.resolve("node-llama-cpp"))));
const version = JSON.parse(readFileSync(join(binding, "package.json"), "utf8")).version;
if (version !== manifest.dependencies["node-llama-cpp"]) throw new Error("Unexpected native binding version");
const platform = process.platform === "darwin" ? "mac" : process.platform;
const arch = process.arch;
const portable = process.argv.includes("--portable");
const backend = process.env.RUNAI_NATIVE_BACKEND ?? (platform === "mac" && arch === "arm64" ? "metal"
  : !portable && platform === "linux" && Bun.which("nvcc") && Bun.which("nvidia-smi") ? "cuda"
  : !portable && platform === "linux" && Bun.which("glslc") ? "vulkan" : "cpu");
if (!["mac", "linux"].includes(platform) || !["arm64", "x64"].includes(arch) ||
    !(platform === "mac" ? [arch === "arm64" ? "metal" : "cpu"] : ["cpu", "cuda", "vulkan"]).includes(backend)) {
  throw new Error(`Unsupported native target: ${platform} ${arch} ${backend}`);
}
const gpu = backend === "cpu" ? false : backend;
const target = [platform, arch, gpu].filter(Boolean).join("-");
const source = join(binding, "llama");
const destination = join(source, "localBuilds", target);
const output = join(root, "out/native", target);
const hash = (file: string) => new Bun.CryptoHasher("sha256").update(readFileSync(file)).digest("hex");
const buildId = [version, native.commit, hash(import.meta.path), target, portable ? "portable" : "local"].join("/");

function run(cmd: string[], cwd: string) {
  const result = Bun.spawnSync(cmd, {
    cwd, stdout: "inherit", stderr: "inherit", stdin: "ignore",
    env: { ...process.env, NODE_PATH: dirname(binding) },
  });
  if (!result.success) throw new Error(`${cmd[0]} failed to build ${target}`);
}

function cached() {
  try {
    const metadata = JSON.parse(readFileSync(join(output, "Release/_nlcBuildMetadata.json"), "utf8"));
    return metadata.buildId === buildId && metadata.sha256 === hash(join(output, "Release/llama-addon.node")) &&
      metadata.buildOptions.llamaCpp.release === native.release && existsSync(join(output, "buildDone.status"));
  } catch {
    return false;
  }
}

async function build(work: string) {
  for (const tool of ["cmake", "node", "patch", "tar"]) {
    if (!Bun.which(tool)) throw new Error(`Install ${tool} for source builds or use @midudev/runai from npm.`);
  }
  const include = process.env.RUNAI_NODE_INCLUDE || resolve(Bun.spawnSync(["node", "-p", "process.execPath"])
    .stdout.toString().trim(), "../../include/node");
  if (!existsSync(join(include, "node.h"))) throw new Error("Set RUNAI_NODE_INCLUDE to your Node header directory.");

  const archive = join(work, "source.tar.gz");
  if (process.env.RUNAI_LLAMA_ARCHIVE) {
    cpSync(process.env.RUNAI_LLAMA_ARCHIVE, archive);
  } else {
    const response = await fetch(`https://github.com/${native.repository}/archive/refs/tags/${native.release}.tar.gz`,
      { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`llama.cpp source download failed (${response.status})`);
    await Bun.write(archive, response);
  }
  if (hash(archive) !== native.sha256) throw new Error("Unexpected llama.cpp source SHA-256");
  const patch = join(source, "patches", native.patch);
  if (hash(patch) !== native.patchSha256) throw new Error("Unexpected metadata patch SHA-256");

  for (const dir of ["CMakeLists.txt", "addon", "cmake", "profiles"]) {
    cpSync(join(source, dir), join(work, dir), { recursive: true });
  }
  const cpp = join(work, "llama.cpp");
  mkdirSync(cpp);
  run(["tar", "-xzf", archive, "--strip-components=1", "-C", cpp], work);
  run(["patch", "-p1", "-i", patch], cpp);
  // node-llama-cpp 3.22.4 predates the new Jinja object and string accessors.
  const renderer = join(work, "addon/AddonJinjaRenderer.cpp");
  let text = readFileSync(renderer, "utf8");
  for (const [from, to] of [
    ["converted->unordered.reserve", "converted->key_index.reserve"],
    ["value->val_str.parts", "value->as_string().parts"],
  ] as const) {
    if (!text.includes(from)) throw new Error("Review the updated Jinja binding");
    text = text.replaceAll(from, to);
  }
  writeFileSync(renderer, text);
  run(["cmake", "-S", ".", "-B", "build", "-DCMAKE_BUILD_TYPE=Release",
    `-DCMAKE_JS_INC=${include}`, "-DCMAKE_CXX_STANDARD=20", "-DBUILD_SHARED_LIBS=OFF",
    `-DGGML_NATIVE=${portable ? "OFF" : "ON"}`, "-DGGML_OPENMP=OFF", "-DGGML_CCACHE=OFF",
    "-DLLAMA_OPENSSL=OFF", "-DGGML_RPC=OFF",
    ...(platform === "mac" ? ["-DCMAKE_SHARED_LINKER_FLAGS=-undefined dynamic_lookup",
      ...(portable ? ["-DCMAKE_OSX_DEPLOYMENT_TARGET=14.0"] : [])] : []),
    ...(gpu === "metal" ? ["-DGGML_METAL=ON", "-DGGML_METAL_EMBED_LIBRARY=ON"] : ["-DGGML_METAL=OFF"]),
    ...(gpu === "cuda" ? ["-DGGML_CUDA=ON"] : []),
    ...(gpu === "vulkan" ? ["-DGGML_VULKAN=ON"] : []),
  ], work);
  const jobs = Math.min(availableParallelism(), gpu === "cuda" ? 3 : 10);
  run(["cmake", "--build", "build", "--config", "Release", "--target", "llama-addon", "--parallel", String(jobs)], work);
  const binary = join(work, "build/llama-addon.node");
  const { getPlatformInfo } = await import(pathToFileURL(join(binding, "dist/bindings/utils/getPlatformInfo.js")).href);
  const metadata = {
    buildId, sha256: hash(binary),
    buildOptions: {
      customCmakeOptions: {}, progressLogs: false, platform, arch, gpu,
      platformInfo: await getPlatformInfo(),
      llamaCpp: { repo: native.repository, release: native.release },
    },
  };
  rmSync(output, { recursive: true, force: true });
  mkdirSync(join(output, "Release"), { recursive: true });
  cpSync(binary, join(output, "Release/llama-addon.node"));
  cpSync(join(cpp, "LICENSE"), join(output, "Release/LICENSE-llama.cpp"));
  writeFileSync(join(output, "Release/_nlcBuildMetadata.json"), JSON.stringify(metadata));
  writeFileSync(join(output, "buildDone.status"), "done\n");
}

if (!cached()) {
  const work = mkdtempSync(join(tmpdir(), "runai-native-"));
  try {
    await build(work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
cpSync(output, destination, { recursive: true });
console.log(`Ready: ${target} · llama.cpp ${native.release} (${native.commit.slice(0, 12)})`);
