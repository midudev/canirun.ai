import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

const BIN_SCRIPT = join(import.meta.dirname, "..", "bin", "runai");
const PACKAGE_INSTALL_SCRIPT = join(import.meta.dirname, "..", "install", "install.sh");
const PUBLIC_INSTALL_SCRIPT = join(import.meta.dirname, "..", "..", "..", "public", "runai", "install.sh");
const PACKAGE_UNINSTALL_SCRIPT = join(import.meta.dirname, "..", "install", "uninstall.sh");
const PUBLIC_UNINSTALL_SCRIPT = join(import.meta.dirname, "..", "..", "..", "public", "runai", "uninstall.sh");

// Keep real shell and symlink behavior while independent processes run concurrently.
async function runProcess(command: string, args: string[], options: { env: Record<string, string>; input?: string }) {
  const child = spawn(command, args, { env: options.env });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  const result = new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    child.once("error", reject);
    child.stdin.once("error", (error: NodeJS.ErrnoException) => {
      // An installer that rejects its inputs may exit before reading the whole script.
      if (error.code !== "EPIPE") reject(error);
    });
    child.once("close", status => resolve({ status, stdout, stderr }));
  });
  child.stdin.end(options.input);
  return result;
}

describe.concurrent("bin/runai", () => {
  let root: string;
  let cli: string;
  let script: string;
  let fakeBunDir: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "runai-bin-"));
    mkdirSync(join(root, "pkg", "bin"), { recursive: true });
    mkdirSync(join(root, "pkg", "dist"));
    script = join(root, "pkg", "bin", "runai");
    copyFileSync(BIN_SCRIPT, script);
    chmodSync(script, 0o755);
    cli = join(root, "pkg", "dist", "cli.js");
    writeFileSync(cli, "");

    // Stand-in for bun that prints the CLI path it was asked to run.
    fakeBunDir = join(root, "fake-bun");
    mkdirSync(fakeBunDir);
    writeFileSync(join(fakeBunDir, "bun"), '#!/bin/sh\nprintf "%s" "$1"\n');
    chmodSync(join(fakeBunDir, "bun"), 0o755);
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function run(entry: string) {
    return runProcess(entry, ["--version"], {
      env: { PATH: `${fakeBunDir}:/usr/bin:/bin` },
    });
  }

  test("finds dist/cli.js when run directly", async () => {
    const result = await run(script);
    expect(result.status).toBe(0);
    expect(realpathSync(result.stdout)).toBe(realpathSync(cli));
  });

  test("finds dist/cli.js through an absolute symlink in another directory", async () => {
    mkdirSync(join(root, "global-bin"));
    const link = join(root, "global-bin", "runai");
    symlinkSync(script, link);

    const result = await run(link);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(realpathSync(result.stdout)).toBe(realpathSync(cli));
  });

  test("follows a chain of relative symlinks", async () => {
    mkdirSync(join(root, "a"));
    mkdirSync(join(root, "b"));
    symlinkSync("../pkg/bin/runai", join(root, "a", "runai"));
    symlinkSync("../a/runai", join(root, "b", "runai"));

    const result = await run(join(root, "b", "runai"));
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(realpathSync(result.stdout)).toBe(realpathSync(cli));
  });
});

describe.concurrent("install/install.sh", () => {
  test("keeps the package and public installer scripts in sync", () => {
    expect(readFileSync(PACKAGE_INSTALL_SCRIPT, "utf8")).toBe(
      readFileSync(PUBLIC_INSTALL_SCRIPT, "utf8"),
    );
  });

  test("rejects unverified bootstrap tools before extraction", async () => {
    const home = mkdtempSync(join(tmpdir(), "runai-tools-"));
    try {
      const result = await runProcess("bash", [], {
        input: "unzip() { echo 'unexpected extraction' >&2; }\ncurl() { echo invalid; }\n" +
          readFileSync(PACKAGE_INSTALL_SCRIPT, "utf8"),
        env: { HOME: home, PATH: "/usr/bin:/bin" },
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("SHA-256 mismatch");
      expect(existsSync(join(home, ".local/share/runai/src"))).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("builds the verified source revision and preserves piped script lines", async () => {
    const root = mkdtempSync(join(tmpdir(), "runai-install-"));
    try {
      const home = join(root, "home");
      const binDir = join(home, ".bun", "bin");
      const checkoutBin = join(home, ".local", "share", "runai", "src", "packages", "runai", "bin");
      mkdirSync(join(home, ".local", "share", "runai", "src", ".git"), { recursive: true });
      mkdirSync(checkoutBin, { recursive: true });

      const sha = "a".repeat(40);
      // Shell functions keep this offline. Commands that consume stdin exercise
      // the same pipe boundary as the real installer.
      const tools = `
bun() {
  case "$1" in
    --version) echo 1.5.0 ;;
    install) [[ "$2" == --frozen-lockfile && "$3" == --ignore-scripts ]] || exit 1; cat >/dev/null ;;
    *) cat >/dev/null ;;
  esac
}
curl() { echo ${sha}; }
git() {
  case "$3" in
    remote) echo https://github.com/midudev/canirun.ai.git ;;
    rev-parse) echo ${sha} ;;
    fetch|checkout) [[ "$*" == *"${sha}" ]] || exit 1; cat >/dev/null ;;
  esac
}
pnpm() { echo "pnpm must not be used" >&2; exit 1; }
`;

      // The pinned runtime must be verified before extraction, including on an upgrade.
      const corruptRuntime = await runProcess("bash", [], {
        input: tools + `
bun() { if [ "$1" = -p ]; then echo "$PREBUILT_VERSION"; elif [ "$1" = --version ]; then echo 1.5.0; else cat >/dev/null; fi; }
uname() { if [ "$1" = -s ]; then echo Darwin; else echo arm64; fi; }
tar() { echo "unexpected extraction" >&2; exit 1; }
` + readFileSync(PACKAGE_INSTALL_SCRIPT, "utf8"),
        env: { HOME: home, PATH: "/usr/bin:/bin" },
      });
      expect(corruptRuntime.status).toBe(1);
      expect(corruptRuntime.stderr).toContain("SHA-256 mismatch for runai-npm.tgz");
      expect(corruptRuntime.stderr).not.toContain("unexpected extraction");
      expect(existsSync(join(binDir, "runai"))).toBe(false);

      // Simulate `runai doctor` attaching a reader to stdin when piped into bash.
      writeFileSync(
        join(checkoutBin, "runai"),
        "#!/bin/sh\ncat >/dev/null\necho 'Doctor finished with warnings.'\n",
      );
      chmodSync(join(checkoutBin, "runai"), 0o755);

      const result = await runProcess("bash", [], {
        input: tools + readFileSync(PACKAGE_INSTALL_SCRIPT, "utf8"),
        env: {
          HOME: home,
          PATH: "/usr/bin:/bin",
        },
      });

      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      expect(realpathSync(join(binDir, "runai"))).toBe(realpathSync(join(checkoutBin, "runai")));
      expect(result.stdout).toContain(`Installing runai from ${sha}`);
      expect(result.stdout).toContain("Doctor finished with warnings.");
      expect(result.stdout).toContain("Done.");
      expect(result.stdout).toContain("Type runai to find models for your hardware.");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe.concurrent("install/uninstall.sh", () => {
  test("keeps the package and public uninstaller scripts in sync", () => {
    expect(readFileSync(PACKAGE_UNINSTALL_SCRIPT, "utf8")).toBe(
      readFileSync(PUBLIC_UNINSTALL_SCRIPT, "utf8"),
    );
  });

  function setupInstall() {
    const root = mkdtempSync(join(tmpdir(), "runai-uninstall-"));
    const home = join(root, "home");
    const pnpmBinDir = join(root, "pnpm-bin");
    const otherBinDir = join(root, "other-bin");
    const checkoutBin = join(home, ".local", "share", "runai", "src", "packages", "runai", "bin");
    const modelsDir = join(home, ".runai", "models");
    mkdirSync(pnpmBinDir, { recursive: true });
    mkdirSync(otherBinDir, { recursive: true });
    mkdirSync(checkoutBin, { recursive: true });
    mkdirSync(modelsDir, { recursive: true });
    writeFileSync(join(modelsDir, "model.gguf"), "");

    writeFileSync(join(checkoutBin, "runai"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(checkoutBin, "runai"), 0o755);
    symlinkSync(join(checkoutBin, "runai"), join(pnpmBinDir, "runai"));

    // An unrelated `runai` (for example the Run:ai CLI) must survive.
    writeFileSync(join(otherBinDir, "runai"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(otherBinDir, "runai"), 0o755);

    const run = (env: Record<string, string> = {}) =>
      runProcess("bash", [], {
        input: readFileSync(PACKAGE_UNINSTALL_SCRIPT, "utf8"),
        env: { HOME: home, PATH: `${pnpmBinDir}:${otherBinDir}:/usr/bin:/bin`, ...env },
      });

    return { root, home, pnpmBinDir, otherBinDir, run };
  }

  test("removes the GitHub install and its models", async () => {
    const { root, home, pnpmBinDir, otherBinDir, run } = setupInstall();
    try {
      const result = await run();
      expect(result.status).toBe(0);
      expect(existsSync(join(pnpmBinDir, "runai"))).toBe(false);
      expect(existsSync(join(home, ".local", "share", "runai"))).toBe(false);
      expect(existsSync(join(home, ".runai"))).toBe(false);
      expect(existsSync(join(otherBinDir, "runai"))).toBe(true);
      expect(result.stdout).toContain(`Another runai is still on your PATH: ${join(otherBinDir, "runai")}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("refuses to delete the home directory", async () => {
    const { root, home, run } = setupInstall();
    try {
      const result = await run({ RUNAI_HOME_DIR: home });
      expect(result.status).toBe(1);
      expect(existsSync(join(home, ".local", "share", "runai"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
