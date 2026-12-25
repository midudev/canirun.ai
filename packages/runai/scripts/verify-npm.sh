#!/usr/bin/env bash
# Install the actual tarball outside the workspace: consumers do not inherit our overrides.
set -euo pipefail

cd "$(dirname "$0")/.."
pnpm run package:npm
archive="$PWD/out/runai-npm.tgz"
(cd out/npm && pnpm pack --out "$archive" --silent)
pnpm_version=$(pnpm --version)
sandbox=$(mktemp -d)
trap 'rm -r -- "$sandbox"' EXIT
cd "$sandbox"
printf '{"name":"runai-consumer","private":true,"packageManager":"pnpm@%s"}\n' "$pnpm_version" >package.json
pnpm add --ignore-scripts "$archive"
pnpm audit --prod
pnpm audit signatures
if grep -Eq '^  (tar|cmake-js)@' pnpm-lock.yaml; then
  echo "Unexpected native build dependencies in the public CLI package." >&2
  exit 1
fi

export HOME="$sandbox" RUNAI_HOME_DIR="$sandbox/.runai" RUNAI_MODEL_DIR="$sandbox/.runai/models"
export RUNAI_DB_PATH="$RUNAI_HOME_DIR/runai.db" RUNAI_TELEMETRY_DISABLED=1 RUNAI_UPDATE_CHECK=0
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
assert.ok(json("home.json").recommendations.length <= 5);
assert.ok(json("browse.json").matches.length);
assert.ok(Array.isArray(json("recommend.json").recommendations));
const plan = json("plan.json");
assert.deepEqual(plan.downloads, plan.recommendations.map(item => item.id));
assert.ok(plan.downloads.length <= 1);
assert.deepEqual(json("list.json").models, []);
const runtime = json("doctor.json").checks.find(check => check.name === "node-llama-cpp");
assert.equal(runtime?.status, "ok", runtime?.detail);
console.log(pkg.name, pkg.version, runtime.detail);
JS
