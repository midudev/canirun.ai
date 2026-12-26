import { expect, test } from "bun:test";
import { chmodSync, existsSync, linkSync, readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliFixture } from "./cli-fixture";

const entry = join(import.meta.dir, "../src/cli.ts");

test("generated keys protect all API routes, survive restarts and stay out of logs", async () => {
  using cli = cliFixture();
  cli.add("fixture");
  const file = join(cli.home, "api-key");
  expect(cli.run(["api-key"]).status).toBe(1);
  expect(existsSync(file)).toBe(false);
  let generated = "";
  for (const override of [undefined, undefined, "private-test-value-for-api"]) {
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null) });
    const port = String(probe.port);
    await probe.stop(true);
    const base = `http://127.0.0.1:${port}`;
    const env = { ...cli.env, RUNAI_API_KEY: override };
    const proc = Bun.spawn([process.execPath, entry, "serve", "--model", join(cli.models, "fixture.gguf"), "--port", port], {
      env, stdin: "ignore", stdout: "pipe", stderr: "pipe",
    });
    try {
      let health: Response | null = null;
      for (let i = 0; i < 80 && !health && proc.exitCode === null; i++) {
        await Bun.sleep(25);
        health = await fetch(base + "/health", { redirect: "error", proxy: "" }).catch(() => null);
      }
      expect(await health?.json()).toEqual({ ok: true, service: "runai", pid: proc.pid });
      expect(statSync(file).mode & 0o777).toBe(0o600);
      const stored = readFileSync(file, "utf8").trim();
      expect(stored).toMatch(/^[a-f0-9]{64}$/);
      if (!generated) generated = stored;
      expect(stored).toBe(generated);
      const key = override ?? generated;
      const header = Bun.spawnSync([process.execPath, entry, "api-key", "--header"], { env, stdin: "ignore" });
      expect(header.stdout.toString()).toBe(`Authorization: Bearer ${key}\n`);
      expect(header.stderr.toString()).toBe("");
      const models = base + "/v1/models";
      const options = { redirect: "error", proxy: "" } as const;
      for (const route of ["models", "completions", "chat/completions", "embeddings"]) {
        const response = await fetch(base + "/v1/" + route, {
          ...options, method: route === "models" ? "GET" : "POST",
        });
        expect(response.status).toBe(401);
        expect(await response.text()).not.toContain(key);
      }
      if (override) {
        expect((await fetch(models, { ...options, headers: { authorization: `Bearer ${generated}` } })).status).toBe(401);
      }
      expect((await fetch(models, { ...options, headers: { authorization: `Bearer ${key}` } })).status).toBe(200);
      const ps = Bun.spawnSync([process.execPath, entry, "ps", "--port", port, "--json"], { env, stdin: "ignore" });
      expect(ps.exitCode).toBe(0);
      expect(ps.stdout.toString()).not.toContain(key);
    } finally {
      if (proc.exitCode === null) proc.kill();
      await proc.exited;
      const logs = await proc.stdout.text() + await proc.stderr.text();
      if (generated) expect(logs).not.toContain(generated);
      if (override) expect(logs).not.toContain(override);
    }
  }
}, 15000);

test("never follows links or reads exposed, truncated or malformed key files", () => {
  using cli = cliFixture();
  const file = join(cli.home, "api-key");
  const original = join(cli.home, "original");
  const value = "a".repeat(64) + "\n";
  const reject = () => {
    const result = cli.run(["api-key"]);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain(value.trim());
  };
  writeFileSync(original, value, { mode: 0o600 });
  symlinkSync(original, file);
  reject();
  unlinkSync(file);
  linkSync(original, file);
  reject();
  unlinkSync(file);
  writeFileSync(file, value);
  chmodSync(file, 0o644);
  reject();
  chmodSync(file, 0o600);
  writeFileSync(file, "");
  reject();
  writeFileSync(file, value.toUpperCase());
  reject();
  writeFileSync(file, value);
  expect(cli.run(["api-key"]).stdout).toBe(value);
  expect(cli.run(["api-key", "--invalid"]).status).toBe(1);
  expect(readFileSync(original, "utf8")).toBe(value);
});
