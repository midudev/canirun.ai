import assert from "node:assert/strict";
import { getLlama, LlamaLogLevel } from "node-llama-cpp";
import native from "../native.json";

// Exercise the selected binary, including on runners without physical GPU access.
// No model is downloaded and no inference is requested.
const backend = process.env.RUNAI_NATIVE_BACKEND;
const gpu = backend === "cpu" ? false : backend;
if (gpu !== false && gpu !== "metal" && gpu !== "vulkan" && gpu !== "cuda") {
  throw new Error("Specify a native backend to verify");
}
const llama = await getLlama({
  gpu, logLevel: LlamaLogLevel.error, build: "never", skipDownload: true, usePrebuiltBinaries: false,
  // The hosted Linux runner has the Vulkan loader but no physical GPU.
  dryRun: gpu === "vulkan",
});
try {
  assert.deepEqual(llama.llamaCppRelease, { repo: native.repository, release: native.release });
  console.log(`Loaded ${native.repository} ${native.release} (${process.platform}/${process.arch}, ${backend}).`);
} finally {
  await llama.dispose();
}
