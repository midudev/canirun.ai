import { execFileSync } from "node:child_process";

// Ship the source revision alongside the installer, even when main advances.
export function GET() {
  const sha = process.env.WORKERS_CI_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA
    || process.env.GITHUB_SHA || execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("Missing runai source revision");
  return new Response(sha, { headers: { "Content-Type": "text/plain" } });
}
