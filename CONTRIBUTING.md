# Contributing to CanIRun.ai

Contributions are welcome! Here are some ways you can help improve the project:

- **Add a model** — add an entry to the `STATIC_MODELS` array in `packages/models/src/index.ts` following the existing pattern (see the `AIModel` interface at the top of that file).
- **Improve hardware detection** — extend the GPU, Apple Silicon, or Mobile databases in `packages/compatibility/src/index.ts`.
- **Report inaccurate results** — [open an issue](https://github.com/midudev/canirun.ai/issues) with your hardware info and the model in question.
- **Fix bugs or improve the UI** — pull requests are always appreciated.

## Model Catalog Policy (Official Sources Only)

We only accept models from their **official publisher**. Third-party uploads or community mirrors are not allowed, as they can distribute modified weights under a trusted name.

When adding or updating a model in `packages/models/src/index.ts`:

- `url` must point to the publisher's own organization (e.g. `Qwen/…`, `google/…`), never to a community mirror or re-upload.
- `ollamaId` must be an entry in the official Ollama library or the publisher's own Ollama namespace. If neither exists, omit it.
- `ggufRepo` and `lmStudioId` must follow the same rule: use the publisher's official repository when one exists.
- Verify that every repository and ID exists before opening a pull request.

## Local Development

**Prerequisites:** [Node.js](https://nodejs.org) 24.22+ (24.x) and [pnpm](https://pnpm.io) 12

```bash
# Fork and clone the repository
git clone https://github.com/<your-username>/canirun.ai.git
cd canirun.ai

# Install dependencies
pnpm install

# Create the local D1 database (first time only)
pnpm db:migrate:local

# Start the development server
pnpm dev
```

The site will be available at [http://localhost:4321](http://localhost:4321).

## Submitting a Pull Request

1. Create a new branch from `main` for your changes.
2. Keep pull requests focused on a single topic or change.
3. Verify your changes work locally before opening the PR.
4. Provide a clear description of what changed and why.
