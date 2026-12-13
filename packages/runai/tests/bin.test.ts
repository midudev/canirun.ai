import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const BIN_SCRIPT = join(import.meta.dirname, "..", "bin", "runai");
const PACKAGE_INSTALL_SCRIPT = join(import.meta.dirname, "..", "install", "install.sh");
const PUBLIC_INSTALL_SCRIPT = join(import.meta.dirname, "..", "..", "..", "public", "runai", "install.sh");
const PACKAGE_UNINSTALL_SCRIPT = join(import.meta.dirname, "..", "install", "uninstall.sh");
const PUBLIC_UNINSTALL_SCRIPT = join(import.meta.dirname, "..", "..", "..", "public", "runai", "uninstall.sh");

describe("bin/runai", () => {
  let root: string;
  let cli: string;
  let script: string;
  let fakeBunDir: string;

  beforeEach(() => {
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

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function run(entry: string) {
    return spawnSync(entry, ["--version"], {
      encoding: "utf8",
      env: { PATH: `${fakeBunDir}:/usr/bin:/bin` },
    });
  }

  test("finds dist/cli.js when run directly", () => {
    const result = run(script);
    expect(result.status).toBe(0);
    expect(realpathSync(result.stdout)).toBe(realpathSync(cli));
  });

  test("finds dist/cli.js through an absolute symlink in another directory", () => {
    mkdirSync(join(root, "global-bin"));
    const link = join(root, "global-bin", "runai");
    symlinkSync(script, link);

    const result = run(link);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(realpathSync(result.stdout)).toBe(realpathSync(cli));
  });

  test("follows a chain of relative symlinks", () => {
    mkdirSync(join(root, "a"));
    mkdirSync(join(root, "b"));
    symlinkSync("../pkg/bin/runai", join(root, "a", "runai"));
    symlinkSync("../a/runai", join(root, "b", "runai"));

    const result = run(join(root, "b", "runai"));
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(realpathSync(result.stdout)).toBe(realpathSync(cli));
  });
});

describe("install/install.sh", () => {
  test("keeps the package and public installer scripts in sync", () => {
    expect(readFileSync(PACKAGE_INSTALL_SCRIPT, "utf8")).toBe(
      readFileSync(PUBLIC_INSTALL_SCRIPT, "utf8"),
    );
  });

  test("rejects unverified bootstrap tools before extraction", () => {
    const home = mkdtempSync(join(tmpdir(), "runai-tools-"));
    try {
      const result = spawnSync("bash", [], {
        input: "bun() { echo 1.4.5; }\npnpm() { echo 0; }\ncurl() { echo invalid; }\n" +
          readFileSync(PACKAGE_INSTALL_SCRIPT, "utf8"),
        encoding: "utf8", env: { HOME: home, PATH: "/usr/bin:/bin" },
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("SHA-256 mismatch");
      expect(existsSync(join(home, ".local/share/runai/src"))).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("builds the verified source revision and preserves piped script lines", () => {
    const root = mkdtempSync(join(tmpdir(), "runai-install-"));
    try {
      const home = join(root, "home");
      const binDir = join(root, "bin");
      const pnpmBinDir = join(home, ".local", "share", "pnpm", "bin");
      const checkoutBin = join(home, ".local", "share", "runai", "src", "packages", "runai", "bin");
      mkdirSync(binDir, { recursive: true });
      mkdirSync(pnpmBinDir, { recursive: true });
      mkdirSync(join(home, ".local", "share", "runai", "src", ".git"), { recursive: true });
      mkdirSync(checkoutBin, { recursive: true });

      const sha = "a".repeat(40);
      // Shell functions keep this offline. Commands that consume stdin exercise
      // the same pipe boundary as the real installer.
      const tools = `
bun() { echo 1.4.5; }
curl() { echo ${sha}; }
git() {
  case "$3" in
    remote) echo https://github.com/midudev/canirun.ai.git ;;
    rev-parse) echo ${sha} ;;
    fetch|checkout) [[ "$*" == *"${sha}" ]] || exit 1; cat >/dev/null ;;
  esac
}
pnpm() {
  case "$1" in
    --version) echo 12.29.0 ;;
    bin) echo "${pnpmBinDir}" ;;
    install) [[ "$2" == --frozen-lockfile ]] || exit 1; cat >/dev/null ;;
    *) cat >/dev/null ;;
  esac
}
`;

      // Simulate `runai doctor` attaching a reader to stdin when piped into bash.
      writeFileSync(
        join(checkoutBin, "runai"),
        "#!/bin/sh\ncat >/dev/null\necho 'Doctor finished with warnings.'\n",
      );
      chmodSync(join(checkoutBin, "runai"), 0o755);

      const result = spawnSync("bash", [], {
        input: tools + readFileSync(PACKAGE_INSTALL_SCRIPT, "utf8"),
        encoding: "utf8",
        env: {
          HOME: home,
          PATH: `${binDir}:/usr/bin:/bin`,
        },
      });

      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout).not.toContain("ERR_PNPM_FETCH_404");
      expect(result.stdout).toContain(`Installing runai from ${sha}`);
      expect(result.stdout).toContain("Doctor finished with warnings.");
      expect(result.stdout).toContain("Done.");
      expect(result.stdout).toContain("runai run qwen3.5-4b");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("install/uninstall.sh", () => {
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
      spawnSync("bash", [], {
        input: readFileSync(PACKAGE_UNINSTALL_SCRIPT, "utf8"),
        encoding: "utf8",
        env: { HOME: home, PATH: `${pnpmBinDir}:${otherBinDir}:/usr/bin:/bin`, ...env },
      });

    return { root, home, pnpmBinDir, otherBinDir, run };
  }

  test("removes the GitHub install and its models", () => {
    const { root, home, pnpmBinDir, otherBinDir, run } = setupInstall();
    try {
      const result = run();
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

  test("refuses to delete the home directory", () => {
    const { root, home, run } = setupInstall();
    try {
      const result = run({ RUNAI_HOME_DIR: home });
      expect(result.status).toBe(1);
      expect(existsSync(join(home, ".local", "share", "runai"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
