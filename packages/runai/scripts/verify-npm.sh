#!/usr/bin/env bash
# Install the actual tarball outside the workspace: consumers do not inherit our overrides.
set -euo pipefail

cd "$(dirname "$0")/.."
bun run package:npm
archive="$PWD/out/runai-npm.tgz"
(cd out/npm && bun pm pack --filename "$archive" --ignore-scripts --quiet)
sandbox=$(mktemp -d)
trap 'rm -r -- "$sandbox"' EXIT
cd "$sandbox"
printf '{"name":"runai-consumer","private":true}\n' >package.json
# The hoisted layout lets npm check the registry signatures, which Bun does not do yet.
bun add --ignore-scripts --linker hoisted "$archive"
bun audit --prod
npm audit signatures
if grep -Eq '^    "(tar|cmake-js|@node-llama-cpp/[^"]+)": \[' bun.lock; then
  echo "Unexpected native build tools or unreviewed binaries in the public CLI package." >&2
  exit 1
fi

export HOME="$sandbox" RUNAI_HOME_DIR="$sandbox/.runai" RUNAI_MODEL_DIR="$sandbox/.runai/models"
export RUNAI_DB_PATH="$RUNAI_HOME_DIR/runai.db" RUNAI_TELEMETRY_DISABLED=1 RUNAI_UPDATE_CHECK=0
export RUNAI_AUTO_SERVE=0
unset RUNAI_API_KEY RUNAI_MODEL
cli=node_modules/.bin/runai
test "$("$cli" --version)" = "$(node_modules/.bin/run-ai --version)"
"$cli" --json >home.json
"$cli" browse qwen --json >browse.json
"$cli" recommend --json >recommend.json
"$cli" recommend --top 1 --install all --dry-run --json >plan.json
"$cli" list --json >list.json
"$cli" ask --help >/dev/null
"$cli" doctor --json >doctor.json
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const json = path => JSON.parse(readFileSync(path, "utf8"));
const pkg = json("node_modules/@midudev/runai/package.json");
assert.equal(pkg.name, "@midudev/runai");
assert.ok(!pkg.scripts?.postinstall);
assert.ok(!pkg.optionalDependencies);
assert.ok(json("home.json").recommendations.length <= 5);
assert.ok(json("browse.json").matches.length);
assert.ok(Array.isArray(json("recommend.json").recommendations));
const plan = json("plan.json");
assert.deepEqual(plan.downloads, plan.recommendations.map(item => item.id));
assert.ok(plan.downloads.length <= 1);
assert.deepEqual(json("list.json").models, []);
const runtime = json("doctor.json").checks.find(check => check.name === "node-llama-cpp");
assert.equal(runtime?.status, "ok", runtime?.detail);
const expected = json("node_modules/@midudev/runai/dist/runtime/llama/llama.cpp.info.json");
assert.ok(runtime.detail.startsWith(`llama.cpp ${expected.tag} ·`));
console.log(pkg.name, pkg.version, runtime.detail);
JS
