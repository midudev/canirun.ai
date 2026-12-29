import { bindings, defineConfig } from "cf/config";

// Written by hand from wrangler.jsonc: `cf migrate` refuses to run in a workspace root.
export default defineConfig({
	accountId: "599228840df452ef6b4df93a2b67c0ee",
	worker: {
		name: "canirun-ai",
		compatibilityDate: "2026-11-01",
		compatibilityFlags: [
			"nodejs_compat",
		],
		workersDev: true,
		previewUrls: true,
		observability: {
			enabled: true,
		},
		// www → apex is handled by a zone Redirect Rule (runs before the Worker).
		domains: [
			"canirun.ai",
			"www.canirun.ai",
		],
		// Canonical URLs, the sitemap and internal links all omit the trailing slash
		// (/model/qwen3.5-9b). Serve those paths directly instead of the default
		// 307 to /model/qwen3.5-9b/, and redirect the slash variant to them.
		assets: {
			htmlHandling: "drop-trailing-slash",
		},
		env: {
			// D1 migrations live in migrations/ (`bun run db:migrate`, which passes --dir).
			DB: bindings.d1({
				name: "canirun-ai",
				id: "7af52729-3912-42c8-945e-ef6ef82ca835",
			}),
			// Per-IP limit for /api/* (enforced in src/middleware.ts).
			API_RATE_LIMITER: bindings.rateLimit({
				namespace: "20261202",
				simple: {
					limit: 15,
					period: 10,
				},
			}),
			ASSETS: bindings.assets(),
		},
	},
});
