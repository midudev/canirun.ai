# runai

Run `runai` to see which language models fit your computer, compare downloads and chat locally. The explorer uses your CPU, GPU and memory to rank models with verified download sources.

This guide covers the current source tree. Packaged versions may differ. See [Development setup](#development-setup) or use the [web installer](https://canirun.ai/runai).

## Install with Homebrew

```bash
brew install midudev/tap/runai
runai doctor
runai
```

Use `brew upgrade midudev/tap/runai` to update. All distributions use llama.cpp v1.3.0, including Metal on Apple silicon. Search by model name to see a known compatibility issue and the file size. The catalog offers verified GGUFs. MLX and safetensors downloads in the same model family may need a different runtime.

## Install from the npm registry

Install [Bun](https://bun.sh/) 1.5.0 or later, then run

```bash
bun add -g @midudev/runai
run-ai doctor
run-ai
```

The package provides both `runai` and `run-ai`. An unrelated CLI also uses the name `runai`. If you already have that command, use a local install and `bun run run-ai` to avoid a global name conflict.

The npm distribution includes the model catalog, compatibility checks and the runtime JavaScript from [node-llama-cpp](https://github.com/withcatai/node-llama-cpp) under its MIT license. CI builds the native bindings from the pinned upstream source for macOS and glibc Linux (x64 and ARM64), including Metal on Apple silicon and Vulkan on Linux x64. No native compiler or postinstall script is required. For CUDA or musl Linux, use the [source installer](https://canirun.ai/runai/install.sh).

## Explore models

Open `runai` in a terminal. The catalog appears on the first run, even with no downloads. Start typing a model, publisher, task or quantization. Try `qwen code`. The selection shows the estimated model footprint against the memory budget, which reserves space for the OS on unified-memory machines.

| Key | Action |
| --- | --- |
| ↑ ↓, PgUp / PgDn | Move through the results |
| ← → | Order by best fit, speed, intelligence, newest release or download size |
| Tab | Switch between the catalog and installed models |
| Ctrl+F | Cycle runnable models, comfortable fits and all sizes |
| Ctrl+P | Pin a model and move to compare intelligence, speed, memory and disk |
| Enter | Open chat for a local model, or review the available GGUF files and confirm a download |
| Ctrl+K | Show model actions, including metadata and removal |
| Ctrl+A | Show the local API and a curl example for the selected installation |
| Ctrl+B | Benchmark the selected installation |
| Ctrl+L | Load or unload a model |
| Ctrl+R | Refresh hardware and files |
| ? / Esc | Show shortcuts / clear search, go back or quit |

**Best** favors comfortable fits, then balances the [Artificial Analysis Intelligence Index](https://artificialanalysis.ai/models/releases), release month, precision and estimated speed. **AA** describes the evaluated model. Local quantization can affect quality. `*` marks an earlier index edition and `—` means no score. Older results contribute a smaller bonus based on peers tested in the same edition. **Intelligence** groups scores by edition, newest first. Comparisons show a point difference only within one edition. The catalog is bundled and works offline.

A checkmark beside a name means installed, and a dot means loaded. In the speed column, `~` marks estimates and `✓` marks a local measurement. Benchmarks generating at least 64 tokens save their average in the local database. Replacing the file or changing the hardware or context invalidates the measurement. The model's maximum context can exceed the runtime context configured with `RUNAI_CONTEXT_SIZE`.

With redirected input or output, `runai` prints up to five recommendations and exits. Use `runai --json` for a machine-readable snapshot. Neither starts the API or downloads models.

## Requirements

- Supported installer platforms: macOS, Linux, and WSL.
- Model recommendation quality is currently optimized for macOS/Apple Silicon.
- [Bun](https://bun.sh/) 1.5.0 or later.
- Source builds require Node.js with headers, CMake, a C++20 compiler, `tar` and `patch`. The first build verifies the pinned llama.cpp archive and compiles the binding. Subsequent builds reuse it. On Linux, set `RUNAI_NATIVE_BACKEND=cpu`, `cuda` or `vulkan` to choose a backend. GPU builds need the corresponding development toolkit.

## Development setup

From the repository root, build and run the local executable without changing your installed CLI.

```bash
bun install --frozen-lockfile
bun run packages:build
bun run --filter @canirun/runai build
./packages/runai/bin/runai
```

For subsequent edits to the CLI, run the source directly.

```bash
bun run --filter @canirun/runai dev
```

## Quick start

### Find a model

```bash
runai recommend --task code --fit --max-size 8 --top 3
runai recommend --sort intelligence --fit
runai browse --sort newest --limit 5
runai browse qwen --sort speed --limit 5
runai browse --sort size --quant Q4_K_M --json
runai recommend --top 3 --install all --dry-run
runai recommend --install 1,2
```

`--fit` limits results to comfortable fits. `--max-size` applies to each file in GiB. `--install all` means only the displayed recommendations. Installed files are skipped. Preview the list and estimated total with `--dry-run` before installing. For scripts, combine `--dry-run` with `--json`.

### Download from the catalog

```bash
runai pull qwen3-0.6b
runai pull qwen3-8b --quant Q4_K_M
runai list
runai show qwen3-0.6b --json
```

`runai browse` and `runai recommend` list models with a known download source. Automatic installs pin a revision and verify the publisher's Hugging Face LFS SHA-256, or use a GGUF model layer pinned by SHA-256 from the official Ollama library. For example, `runai run qwen3.6-35b-a3b` downloads Q4_K_M (20.2 GiB) without requiring Ollama. Models without a verified source may require a direct URL. Only use sources you trust. For a direct file without a Hugging Face LFS digest, supply the publisher's SHA-256 with `runai pull <url> --sha256 <digest>` or `runai run <url> --sha256 <digest>`. A matching digest confirms the file matches the supplied checksum, without establishing that its contents are safe.

### Chat or ask one question

```bash
runai chat qwen3-0.6b
runai ask -m qwen3-0.6b "How do I reverse a list in Python?"
git diff | runai ask -m qwen3-0.6b "Review this diff" --stats
runai ask -m qwen3-0.6b --system "Answer in Spanish" --no-think --max-tokens 64 --json "What is DNS?"
```

`ask` uses installed files and never downloads a model. It accepts a question, up to 1 MiB of piped text, or both. When you omit `-m`, it uses `RUNAI_MODEL`, the running model or API default, or your only installed model. With multiple installations, specify a model. `--stats` sends timing to stderr so stdout is still usable in a pipeline. `--no-think` requests a zero thought budget on models that support it.

In chat, use ↑/↓ for prompt history, PgUp/PgDn for the conversation and Esc to stop generation or go back. Paste multiline text and press Enter to send. `/clear` starts a fresh conversation, `/fast` toggles the thought budget, and `/think` toggles visibility. `/help` lists controls.

### Keep a model ready

```bash
runai load qwen3-0.6b
runai ps --json
runai bench qwen3-0.6b --rounds 3
runai ask "What is a trie?"
runai unload
runai stop
```

`load` starts the API if needed and warms up the selected model. `unload` frees the weights and leaves the API running. Chat, one-shot queries and benchmarks can share the loaded weights through a private Unix socket under `RUNAI_HOME_DIR/ipc`. Each chat keeps its own history in memory. Use `--standalone` with `chat`, `ask` or `bench` to run independently. Restart an older server once to enable these controls.

### Start the OpenAI-compatible API

In an interactive terminal, opening `runai` with installed models, installing a model or starting chat starts or reuses the background API at `http://127.0.0.1:11435/v1`. Press Ctrl+A on a local model for a curl example. The API loads weights on demand and keeps running after you exit the CLI. Use `runai stop` or the API menu to stop it. No login service is installed.

The API requires a bearer key. On the first start, runai creates one for you. After upgrading from a version that allowed anonymous requests, run `runai stop` and start the API again. Configure existing OpenAI clients with `OPENAI_API_KEY=$(runai api-key)`. If you already set `RUNAI_API_KEY`, keep using it in both the server and client environments.

To control startup manually, set `RUNAI_AUTO_SERVE=0` and use `runai serve --detach` for background operation or the following command for foreground operation.

```bash
bun run serve --model /path/to/model.gguf --port 11435
```

Equivalent alias:

```bash
bun run api --model /path/to/model.gguf
```

Endpoints:

- `GET /health`
- `GET /v1/models`
- `POST /v1/chat/completions`
- `POST /v1/completions`
- `POST /v1/embeddings`

`chat.completions` example:

```bash
runai api-key --header | curl --noproxy '*' -H @- -s http://127.0.0.1:11435/v1/chat/completions \
  -H "content-type: application/json" \
  -d '{
    "model":"auto",
    "messages":[{"role":"user","content":"Give me a short sentence about local AI"}],
    "stream": false
  }'
```

Streaming example:

```bash
runai api-key --header | curl --noproxy '*' -H @- -N http://127.0.0.1:11435/v1/chat/completions \
  -H "content-type: application/json" \
  -d '{
    "model":"auto",
    "messages":[{"role":"user","content":"Count to 5"}],
    "stream": true
  }'
```

## Doctor Command

Validates runtime, directory access, `node-llama-cpp`, and model consistency:

```bash
bun run dev doctor
bun run dev doctor --json
bun run dev doctor --model /path/to/model.gguf
```

## Local API security

The server listens on IPv4 loopback and checks `Authorization: Bearer <key>` on every `/v1` request. Browser origins are checked separately. CORS preflight and daemon discovery remain available. `/health` returns only service status and PID.

The generated 256-bit key lives in `$RUNAI_HOME_DIR/api-key` (default `~/.runai/api-key`, mode `0600`). Processes running as your user can read it. Keep it private and only pass it to trusted local clients. The CLI reads it automatically when connecting to the private socket. `runai api-key` writes to a pipe or redirected output only. To rotate the generated key, stop all runai servers, remove that key file and restart the API. To manage your own key, set `RUNAI_API_KEY` before startup. The override is never written to disk by runai. Restart the server after changing it.

Only installed models and the model selected when starting the server are available over HTTP. Requests are limited to 1 MiB, 1,024 chat messages, 128 prompts or embedding inputs and 16 stop sequences. One inference runs at a time. The deadline covers queueing and generation. Native loading and individual embedding operations can finish before cancellation takes effect.

The CLI restricts its default directories to `0700`, including older installations, and its database, SQLite sidecars, logs, PID file and update cache to `0600`. It preserves permissions on custom parent directories. It strips credentials, query parameters and fragments from stored source URLs. Inference telemetry labels non-catalog models as `custom`.

## Environment Variables

- `RUNAI_MODEL_DIR`: model directory (default: `~/.runai/models`).
- `RUNAI_HOME_DIR`: home directory (default: `~/.runai`).
- `RUNAI_DB_PATH`: SQLite path for installed models (default: `~/.runai/runai.db`).
- `RUNAI_REQUEST_TIMEOUT` sets the API deadline in seconds (default 300, range 1–3600).
- `RUNAI_MAX_QUEUE` limits waiting requests (default 64).
- `RUNAI_MAX_TOKENS` caps output tokens per request (default 2048), bounded by `RUNAI_CONTEXT_SIZE` (default 4096).
- `RUNAI_ALLOWED_ORIGINS` lists trusted HTTP(S) browser origins separated by commas, e.g. `http://localhost:5173`. By default only the local API's own origins and native clients without an Origin header are accepted. Keep the service on loopback.
- `RUNAI_PORT`: default API port (default: `11435`).
- `RUNAI_API_KEY` overrides the generated key. Use a random secret of 16–512 printable ASCII characters without spaces.
- `RUNAI_AUTO_SERVE` defaults to interactive sessions. Set it to `0` to disable automatic startup or `1` to enable it for non-interactive model use too.
- `RUNAI_MODEL` selects a default model for the API, chat and one-shot queries.
- `RUNAI_KEEP_ALIVE` sets the idle time in seconds before freeing a loaded model. The default is 300. Set it to 0 to keep the model loaded.
- `RUNAI_TELEMETRY_DISABLED=1`: disables anonymous telemetry.
- `RUNAI_TELEMETRY_ENDPOINT`: telemetry endpoint (optional).

## Packaging

The workspace package stays private under `@canirun/runai`. After the development build, run `bun run --filter @canirun/runai verify:npm` from the repository root. This builds a host-specific `packages/runai/out/runai-npm.tgz`, installs it in a temporary project and checks its dependency audit, signatures, executables and native runtime. Publish only the multi-platform tarball from the signed CI release as `@midudev/runai`.

The native source tag, original commit, archive checksum and binding patch checksum are pinned in `native.json`. CI checks the original commit against OSV and records each binary's SHA-256 in `runai-components.json`. The runtime refuses mismatched releases and disables fallback downloads and automatic compilation.

## Package Scripts

```bash
bun run dev
bun run build
bun run test
bun run recommend
bun run browse
bun run serve
bun run api
```

Run `bun scripts/update-gguf-sizes.ts` after changing the publisher GGUF repositories. Review the generated sizes and quantizations in `src/gguf-sizes.json`. The installer still verifies publisher metadata and file digests at download time.

To check the advertised download sources before a release, run the following from `packages/runai`. It checks the file size and GGUF header over the network. The full digest is verified during installation.

```bash
bun scripts/check-sources.ts
```

For Ollama library models, record the single `application/vnd.ollama.image.model` layer's SHA-256 and byte size in `packages/models/src/runai-ollama.json` with the quantization from the manifest's GGUF config. Exclude projectors, adapters, cloud models and unsupported architectures. Review each new digest before updating the catalog.

Smoke test:

```bash
./scripts/smoke.sh
```

## Quick Installer

macOS / Linux:

```bash
./install/install.sh
```

The installer fetches the Git commit published at `https://canirun.ai/runai/revision.txt`, verifies the checkout and installs with the frozen lockfile. If Bun is missing, it is bootstrapped from a pinned upstream release with SHA-256 verification. Existing local edits stop the update.

On supported systems the installer verifies the SHA-256 of the matching release archive and extracts only the native modules for your platform. A checksum mismatch stops installation. CUDA, musl Linux, custom backends, incompatible binaries and source revisions without a matching release pin require the source build tools listed above.

CI builds, packages and attests a release only while `version` in `package.json` has no `runai-v<version>` tag. Other changes reuse the cached native binaries. To rebuild and attest a tagged version, run the `runai security` workflow manually on `main`.

When publishing a release, verify the CI archive and attestations first. Then update `PREBUILT_VERSION` and the `runai-npm.tgz` checksum in both copies of `install.sh`.

Use `runai update --check` to check GitHub Releases. The main branch package version is an informational fallback. For a managed installation, `runai update` fetches the corresponding official Git tag after confirmation. Use `--yes` for unattended upgrades. Developer checkouts are left untouched. For versions before 0.2.2, rerun the installer once to get the new updater.

### Verify release files

Download the source archive, native component inventory and checksums from [GitHub Releases](https://github.com/midudev/canirun.ai/releases). Check the signed GitHub build provenance before extracting the archive. From the download directory, run

```bash
gh attestation verify runai-source.tar.gz --repo midudev/canirun.ai --signer-workflow midudev/canirun.ai/.github/workflows/runai-security.yml
gh attestation verify runai-components.json --repo midudev/canirun.ai --signer-workflow midudev/canirun.ai/.github/workflows/runai-security.yml
shasum -a 256 -c SHA256SUMS
```

The installer pins a Git revision and checks bootstrap hashes. Verification of release archive attestations is a separate step.

To uninstall (macOS / Linux / WSL):

```bash
curl -fsSL https://canirun.ai/runai/uninstall.sh | bash
```

This also deletes downloaded models and data in `~/.runai`. Bun is left installed.
