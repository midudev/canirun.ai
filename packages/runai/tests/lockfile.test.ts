import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";

// node-llama-cpp ships optional prebuilt binaries. runai only loads the runtime it
// builds from native.json, so an updated lockfile must not bring them back.
test("keeps the unreviewed node-llama-cpp binaries out of the lockfile", () => {
  const lock = readFileSync(new URL("../../../bun.lock", import.meta.url), "utf8");
  expect(lock).toContain('"node-llama-cpp": [');
  expect(lock).not.toContain('"@node-llama-cpp/');
});
