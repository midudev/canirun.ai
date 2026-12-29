// OSV needs the original ggml-org commit. A repackaged tree has different ancestry.
import native from "../native.json";

// Reviewed advisories in ggml-rpc, which build-native.ts leaves out of every binary.
// Remove them once native.json pins a release with the fix (newer than b13656).
const rpcAdvisories = ["CVE-2026-155920", "CVE-2026-158483"];
if (!(await Bun.file(new URL("build-native.ts", import.meta.url)).text()).includes('"-DGGML_RPC=OFF"')) {
  throw new Error("The reviewed ggml-rpc advisories only apply to builds with GGML_RPC=OFF");
}

const ref = `refs/tags/${native.release}`;
const tag = Bun.spawnSync(["git", "ls-remote", "--tags", "https://github.com/ggml-org/llama.cpp.git", ref, ref + "^{}"]);
if (!tag.success) throw new Error("Cannot verify the llama.cpp release tag");
const refs = new Map(tag.stdout.toString().trim().split("\n").map(line => {
  const [hash, name] = line.split("\t");
  return [name, hash] as const;
}));
if (native.repository !== "ggml-org/llama.cpp" || (refs.get(ref + "^{}") ?? refs.get(ref)) !== native.commit) {
  throw new Error("The release tag does not match the reviewed llama.cpp commit");
}

const response = await fetch("https://api.osv.dev/v1/query", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ commit: native.commit }),
  signal: AbortSignal.timeout(30_000),
});
if (!response.ok) throw new Error(`OSV query failed (${response.status})`);
const result = await response.json() as { vulns?: { id: string }[]; next_page_token?: string };
const pending = result.vulns?.filter(v => !rpcAdvisories.includes(v.id)) ?? [];
if (result.next_page_token || pending.length) {
  throw new Error(`Review llama.cpp advisories before publishing: ${pending.map(v => v.id).join(", ")}`);
}
console.log(`OSV returned no unreviewed advisories for ${native.repository} ${native.release} (${native.commit}).`);
