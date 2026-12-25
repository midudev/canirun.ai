import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// CLI invocations must never see the developer's models or background server.
export function cliFixture() {
  const home = mkdtempSync(join(tmpdir(), "runai-"));
  const models = join(home, "models");
  mkdirSync(models);
  const env = {
    ...process.env,
    RUNAI_HOME_DIR: home,
    RUNAI_MODEL_DIR: models,
    RUNAI_DB_PATH: join(home, "runai.db"),
    RUNAI_TELEMETRY_DISABLED: "1",
    RUNAI_AUTO_SERVE: "0",
    RUNAI_UPDATE_CHECK: "0",
    RUNAI_API_KEY: undefined,
    RUNAI_MODEL: undefined,
  };
  return {
    home,
    models,
    env,
    add(id: string) { writeFileSync(join(models, id + ".gguf"), "GGUF"); },
    run(args: string[], input = "") {
      const proc = Bun.spawnSync([process.execPath, join(import.meta.dir, "../src/cli.ts"), ...args], {
        env,
        stdin: input ? Buffer.from(input) : "ignore",
      });
      return { status: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
    },
    [Symbol.dispose]() { rmSync(home, { recursive: true, force: true }); },
  };
}
