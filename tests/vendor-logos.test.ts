import { expect, it } from "bun:test";

// Astro resolves the hashed sprite URL during bun run build. The CLI-only CI
// job runs the unit suite without generating the website.
const assets = new URL("../.cloudflare/output/v1/workers/default/assets/", import.meta.url);
const home = Bun.file(new URL("index.html", assets));

it.skipIf(!(await home.exists()))("resolves every vendor logo on the rendered homepage", async () => {
  const html = await home.text();
  const logos = [...html.matchAll(/<use\b[^>]*\shref="([^"#]*)#(vl-[\w-]+)"/g)];
  expect(logos.length).toBeGreaterThan(0);

  const documents = new Map([["", html]]);
  for (const [, file, id] of logos) {
    if (!documents.has(file)) {
      documents.set(file, await Bun.file(new URL(file.replace(/^\//, ""), assets)).text());
    }
    const symbol = '<symbol id="' + id + '"';
    expect(documents.get(file)!.includes(symbol), file + "#" + id).toBe(true);
  }
});
