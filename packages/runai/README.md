# runai

Local AI runtime with hardware-aware model recommendations and an OpenAI-compatible API.

## Install from the npm registry

Install [Bun](https://bun.sh/) 1.4.5 or later, then run

```bash
pnpm add -g @midudev/runai
run-ai doctor
run-ai recommend
```

The package provides both `runai` and `run-ai`. An unrelated CLI also uses the name `runai`. If you already have that command, use a local install and `pnpm exec run-ai` to avoid a global name conflict.

The npm distribution includes the model catalog, compatibility checks and the runtime JavaScript from [node-llama-cpp](https://github.com/withcatai/node-llama-cpp) under its MIT license. It uses official prebuilt native packages, so keep optional dependencies enabled. No native compiler or postinstall script is required. For systems without a matching binary, such as musl Linux, use the [source installer](https://canirun.ai/runai/install.sh).

## Features

- GGUF model recommendations optimized for your machine.
- Guided model installation from the official catalog.
- Local terminal chat with streaming output.
- OpenAI-compatible local API (`/v1/chat/completions`, `/v1/completions`, `/v1/models`).
- `doctor` command to validate runtime, environment, and installed models.

## Requirements

- Supported installer platforms: macOS, Linux, and WSL.
- Model recommendation quality is currently optimized for macOS/Apple Silicon.
- [pnpm](https://pnpm.io/) installed.
- [Bun](https://bun.sh/) 1.4.5 or later.

## Development Setup

```bash
cd packages/runai
pnpm install
```

To run the local CLI binary:

```bash
pnpm run dev -- --help
```

## Quick Start

### 1) Recommend and install models

```bash
pnpm run recommend
```

Useful options:

```bash
pnpm run recommend -- --top 5
pnpm run recommend -- --json
pnpm run recommend -- --install all
pnpm run recommend -- --install 1,2
pnpm run recommend -- --install qwen3-0.6b
```

### 2) Browse the catalog

```bash
pnpm run browse -- qwen --limit 10
pnpm run browse -- --json
```

### 3) Pull a GGUF model manually

```bash
pnpm run dev -- pull "https://huggingface.co/<repo>/resolve/main/model.gguf?download=true" --name my-model.gguf
```

`runai browse` and `runai recommend` list models with a known download source. Automatic installs pin a revision and verify the publisher's Hugging Face LFS SHA-256, or use a GGUF model layer pinned by SHA-256 from the official Ollama library. For example, `runai run qwen3.6-35b-a3b` downloads Q4_K_M (20.2 GiB) without requiring Ollama. Models without a verified source may require a direct URL. Only use sources you trust. For a direct file without a Hugging Face LFS digest, supply the publisher's SHA-256 with `runai pull <url> --sha256 <digest>` or `runai run <url> --sha256 <digest>`. A matching digest confirms the file matches the supplied checksum, without establishing that its contents are safe.

### 4) Start local interactive chat

After an interactive download, runai offers the local API, chat, model details and a benchmark. The download shows an estimated time remaining when the size and transfer rate are known. Running `runai run <model>` again opens chat directly for an installed model.

```bash
pnpm run dev -- chat
```

You can also pass a model path or ID:

```bash
pnpm run dev -- chat --model /path/to/model.gguf
pnpm run dev -- chat --model qwen3-0.6b
```

### 5) Start the OpenAI-compatible API

In an interactive terminal, opening `runai` with installed models, installing a model or starting chat starts or reuses the background API at `http://127.0.0.1:11435/v1`. The first menu option shows a curl example for your model. The API loads weights on demand and keeps running after you exit the CLI. Use `runai stop` or the API menu to stop it. No login service is installed.

Set `RUNAI_API_KEY` before startup to require authentication. Restart the server after changing its environment. To control startup manually, set `RUNAI_AUTO_SERVE=0` and use `runai serve --detach` for background operation or the following command for foreground operation.

```bash
pnpm run serve -- --model /path/to/model.gguf --port 11435
```

Equivalent alias:

```bash
pnpm run api -- --model /path/to/model.gguf
```

Endpoints:

- `GET /health`
- `GET /v1/models`
- `POST /v1/chat/completions`
- `POST /v1/completions`

`chat.completions` example:

```bash
curl -s http://localhost:11435/v1/chat/completions \
  -H "content-type: application/json" \
  -d '{
    "model":"auto",
    "messages":[{"role":"user","content":"Give me a short sentence about local AI"}],
    "stream": false
  }'
```

Streaming example:

```bash
curl -N http://localhost:11435/v1/chat/completions \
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
pnpm run dev -- doctor
pnpm run dev -- doctor --json
pnpm run dev -- doctor --model /path/to/model.gguf
```

## Local API security

The server listens on IPv4 loopback. Set `RUNAI_API_KEY` to a random secret of 16–512 printable ASCII characters without spaces to require `Authorization: Bearer <key>` on every `/v1` request. Supply it through the environment and configure your OpenAI client with the same key. Without a key, local applications can use the API. Browser origins are checked separately. CORS preflight and daemon discovery remain available. With a key, `/health` returns only service status and PID.

Only installed models and the model selected when starting the server are available over HTTP. Requests are limited to 1 MiB, 1,024 chat messages, 128 prompts or embedding inputs and 16 stop sequences. One inference runs at a time. The deadline covers queueing and generation. Native loading and individual embedding operations can finish before cancellation takes effect.

New state directories are private. The CLI restricts permissions on its database, logs, PID file and update cache. It strips credentials, query parameters and fragments from stored source URLs. Inference telemetry labels non-catalog models as `custom`.

## Environment Variables

- `RUNAI_MODEL_DIR`: model directory (default: `~/.runai/models`).
- `RUNAI_HOME_DIR`: home directory (default: `~/.runai`).
- `RUNAI_DB_PATH`: SQLite path for installed models (default: `~/.runai/runai.db`).
- `RUNAI_REQUEST_TIMEOUT` sets the API deadline in seconds (default 300, range 1–3600).
- `RUNAI_MAX_QUEUE` limits waiting requests (default 64).
- `RUNAI_MAX_TOKENS` caps output tokens per request (default 2048), bounded by `RUNAI_CONTEXT_SIZE` (default 4096).
- `RUNAI_ALLOWED_ORIGINS` lists trusted HTTP(S) browser origins separated by commas, e.g. `http://localhost:5173`. By default only the local API's own origins and native clients without an Origin header are accepted. Keep the service on loopback.
- `RUNAI_PORT`: default API port (default: `11435`).
- `RUNAI_AUTO_SERVE` defaults to interactive sessions. Set it to `0` to disable automatic startup or `1` to enable it for non-interactive model use too.
- `RUNAI_MODEL`: default model for `serve/api`.
- `RUNAI_TELEMETRY_DISABLED=1`: disables anonymous telemetry.
- `RUNAI_TELEMETRY_ENDPOINT`: telemetry endpoint (optional).

## Packaging

The workspace package stays private under `@canirun/runai`. After a frozen workspace install and `pnpm packages:build`, run `pnpm --filter @canirun/runai run verify:npm` from the repository root. This builds `packages/runai/out/runai-npm.tgz`, installs it in a temporary project and checks its dependency audit, signatures, executables and native runtime. Publish only this checked tarball as `@midudev/runai`.

## Package Scripts

```bash
pnpm run dev
pnpm run build
pnpm run test
pnpm run recommend
pnpm run browse
pnpm run serve
pnpm run api
```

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

The installer fetches the Git commit published at `https://canirun.ai/runai/revision.txt`, verifies the checkout and installs with the frozen lockfile. Missing build tools are bootstrapped from pinned upstream releases with SHA-256 verification. Existing local edits stop the update.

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

This also deletes downloaded models and data in `~/.runai`. Bun and pnpm are left installed.
