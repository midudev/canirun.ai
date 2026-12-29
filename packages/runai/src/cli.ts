#!/usr/bin/env bun

function setupHardExitOnCtrlC(): void {
  let exiting = false;
  const hardExit = (): void => {
    if (exiting) return;
    exiting = true;
    process.stdout.write("\n");
    process.exit(130);
  };

  process.on("SIGINT", hardExit);
  if (process.stdin.isTTY) {
    process.stdin.on("data", (chunk: string | Buffer) => {
      if (typeof chunk !== "string" && chunk.length === 1 && chunk[0] === 0x03) {
        hardExit();
      }
    });
    process.stdin.unref();
  }
}

function printHelp(): void {
  console.log(`
runai - local AI runtime (Bun + llama.cpp)

Usage:
  runai                                  Explore your hardware and compatible models
  runai --json                           Print hardware and five recommendations
  runai run [model-or-url]               Download and choose an action, or chat if installed
  runai ask [question] [-m model]        Answer once using an installed model or piped input
  runai pull [model-or-url] [--quant Q4_K_M]  Download a compatible GGUF
  runai serve [--detach]                 Start the local OpenAI-compatible API
  runai api-key [--header]               Pipe the local API key to a client
  runai list                             List installed models
  runai ps                               Show the model currently in memory
  runai stop                             Stop the background API
  runai doctor                           Diagnose this installation
  runai update                           Update the CLI to the latest version

Discover:
  runai recommend [--top N] [--json]     Hardware-aware recommendations
  runai browse [query] [--limit N]       Search model catalog
    --task code|chat|reasoning|edge|multilingual|vision|rag
    --sort best|intelligence|newest|size|speed   --max-size GiB   --fit   --quant Q4_K_M
    AA = Artificial Analysis Intelligence Index, grouped by edition. * = earlier edition.
  runai recommend --install 1,2|all|id [--dry-run]   Preview or install your selection

Advanced:
  runai chat [model] [--no-think]        Open interactive chat
  runai pull <url> [--name ...] [--sha256 ...]  Verify and save a GGUF file
  runai show [model] [--json]            Show model metadata & info
  runai bench [model] [--rounds N] [--json]  Measure speed and time to first token
  runai load [model] [--port N]          Start the API and keep a model in memory
  runai unload [--port N]                Free the model, leave the API running
  runai load|ps|unload --json            Inspect the local runtime from scripts
  runai import [--json]                  Find GGUF equivalents for Ollama models
  runai list|doctor --json                Machine-readable diagnostics
  runai update --check [--json]          Check for a newer CLI without installing
  runai --help | --version

Ask:
  runai ask "Summarize this" < notes.md
  git diff | runai ask "Review this diff" --stats
  --model <id>   --system <text>   --max-tokens N   --temperature 0..2
  --no-think     --json            --stats          --standalone

API endpoints:
  POST /v1/chat/completions     Chat completions (OpenAI-compatible)
  POST /v1/completions          Text completions
  POST /v1/embeddings           Generate embeddings
  GET  /v1/models               List available models

Environment:
  RUNAI_MODEL_DIR         Model storage directory (~/.runai/models)
  RUNAI_PORT              API server port (11435)
  RUNAI_AUTO_SERVE        Start the API on interactive model use (0 off, 1 also in scripts)
  RUNAI_MODEL             Default model for API
  RUNAI_API_KEY           Override the generated bearer key (16–512 non-space ASCII characters)
  RUNAI_REQUEST_TIMEOUT   Request deadline in seconds (300)
  RUNAI_ALLOWED_ORIGINS   Comma-separated browser origins for the local API
  RUNAI_KEEP_ALIVE        Idle model unload time in seconds (300)
  RUNAI_MAX_QUEUE         Max queued requests (64)
  RUNAI_MAX_TOKENS        Default max tokens (2048)
  RUNAI_CONTEXT_SIZE      Max inference context tokens (4096)
  RUNAI_HARDWARE_CACHE_TTL  Hardware cache time in seconds (30)
  RUNAI_TELEMETRY_DISABLED=1  Disable anonymous telemetry
  RUNAI_UPDATE_CHECK=0    Disable background CLI update checks
  OLLAMA_MODELS           Ollama model dir for import (~/.ollama/models)
`);
}

async function main(): Promise<void> {
  const [, , cmd, ...args] = process.argv;
  // Some package managers forward the separator for scripts that already include a command.
  if (args[0] === "--" && ["serve", "api", "browse", "recommend"].includes(cmd ?? "")) args.shift();

  if (!cmd && process.stdin.isTTY && process.stdout.isTTY && process.env.TERM !== "dumb") {
    const { handleHome } = await import("./commands/home");
    await handleHome();
    return;
  }

  const flags = args.includes("--") ? args.slice(0, args.indexOf("--")) : args;
  if (cmd === "--help" || cmd === "-h" || cmd === "help" || flags.includes("--help") || flags.includes("-h")) {
    printHelp();
    return;
  }
  if (!cmd || cmd === "--json") {
    if (args.length) throw new Error("For additional filters use `runai recommend --json`.");
    const { handleRecommend } = await import("./commands/recommend-install");
    await handleRecommend(["--top", "5", ...(cmd ? ["--json"] : [])], { summary: true });
    return;
  }
  if (cmd === "--version" || cmd === "-v") {
    const { RUNAI_VERSION } = await import("./config");
    console.log(`runai ${RUNAI_VERSION}`);
    return;
  }

  if (cmd === "run") {
    const { handleRun } = await import("./commands/run");
    await handleRun(args);
    return;
  }
  if (cmd === "recommend") {
    const { handleRecommend } = await import("./commands/recommend-install");
    await handleRecommend(args);
    return;
  }
  if (cmd === "browse") {
    const { handleBrowse } = await import("./commands/simple");
    await handleBrowse(args);
    return;
  }
  if (cmd === "pull") {
    const { handlePull } = await import("./commands/simple");
    await handlePull(args);
    return;
  }
  if (cmd === "api-key") {
    const { printApiKey } = await import("./api-key");
    printApiKey(args);
    return;
  }
  if (cmd === "serve" || cmd === "api") {
    if (args.includes("--detach") || args.includes("-d")) {
      const { handleDaemon } = await import("./commands/daemon");
      await handleDaemon(args.filter((a) => a !== "--detach" && a !== "-d"));
      return;
    }
    const { handleServe } = await import("./commands/simple");
    if (!await handleServe(args)) process.exitCode = 1;
    return;
  }
  if (cmd === "ask" || (cmd === "chat" && (!process.stdin.isTTY || !process.stdout.isTTY))) {
    const { handleAsk } = await import("./commands/ask");
    await handleAsk(args, cmd);
    return;
  }
  if (cmd === "chat") {
    const { handleChat } = await import("./commands/chat");
    await handleChat(args);
    return;
  }
  if (cmd === "list" || cmd === "ls") {
    const { handleList } = await import("./commands/list");
    await handleList(args);
    return;
  }
  if (cmd === "show" || cmd === "info") {
    const { handleShow } = await import("./commands/show");
    await handleShow(args);
    return;
  }
  if (cmd === "bench" || cmd === "benchmark") {
    const { handleBench } = await import("./commands/bench");
    await handleBench(args);
    return;
  }
  if (cmd === "import") {
    const { handleImport } = await import("./commands/import-ollama");
    await handleImport(args);
    return;
  }
  if (cmd === "load") {
    const { handleLoad } = await import("./commands/model-lifecycle");
    await handleLoad(args);
    return;
  }
  if (cmd === "unload") {
    const { handleUnload } = await import("./commands/model-lifecycle");
    await handleUnload(args);
    return;
  }
  if (cmd === "ps") {
    const { handlePs } = await import("./commands/model-lifecycle");
    await handlePs(args);
    return;
  }
  if (cmd === "stop") {
    const { handleStop } = await import("./commands/daemon");
    const { parseArgs } = await import("node:util");
    const { portNumber } = await import("./args");
    const { values } = parseArgs({ args, options: { port: { type: "string" } } });
    await handleStop(values.port === undefined ? undefined : portNumber(values.port));
    return;
  }
  if (cmd === "doctor") {
    const { handleDoctor } = await import("./commands/doctor");
    await handleDoctor(args);
    return;
  }
  if (cmd === "update" || cmd === "upgrade") {
    const { handleUpdate } = await import("./commands/update");
    await handleUpdate(args);
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

if (Bun.semver.order(Bun.version, "1.5.0") < 0) {
  console.error("runai requires Bun 1.5.0 or newer.");
  process.exit(1);
}
process.umask(0o077);
if (!["serve", "api"].includes(process.argv[2] ?? "")) setupHardExitOnCtrlC();
try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
