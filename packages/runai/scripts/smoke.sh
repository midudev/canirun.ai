#!/usr/bin/env bash
set -euo pipefail

# These checks read the local catalog. Keep both CLI calls offline.
export RUNAI_TELEMETRY_DISABLED=1 RUNAI_UPDATE_CHECK=0
echo "== runai smoke test =="

echo "[1/4] recommend"
bun run recommend --top 3 >/dev/null &
recommend=$!

echo "[2/4] browse"
bun run browse qwen --limit 5 >/dev/null &
browse=$!

echo "[3/4] openai payload contract via tests"
echo "[4/4] recommendation tests"
status=0
bun test --parallel=2 --parallel-delay=0 tests/openai-contract.test.ts tests/recommend.test.ts >/dev/null || status=1
wait "$recommend" || status=1
wait "$browse" || status=1
if [ "$status" -ne 0 ]; then exit "$status"; fi

echo "Smoke test passed."
