import { defineMiddleware } from "astro:middleware";
import { json } from "./lib/api-response";

// Per-IP rate limit for the public API (/api/*), backed by the Workers
// Rate Limiting binding `API_RATE_LIMITER` (see wrangler.jsonc).
// The zone also has a site-wide WAF rate limiting rule; this one is stricter
// and only applies to API routes, which run on the Worker.
const RATE_LIMIT_PERIOD_SECONDS = 10;

export const onRequest = defineMiddleware(async (context, next) => {
  if (!context.isPrerendered && /^\/(?:[^/]+)\/?$/.test(context.url.pathname)) {
    let path = context.url.pathname
    try {
      path = decodeURIComponent(path)
    } catch {
      return next()
    }
    if (/^\/(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3001-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65][^/]*|kullanın)\/?$/u.test(path)) {
      return context.redirect("/", 301)
    }
  }
  if (
    context.isPrerendered ||
    context.request.method === "OPTIONS" ||
    !context.url.pathname.startsWith("/api/")
  ) {
    return next();
  }

  // Imported lazily so prerendering (Node) never loads the Workers runtime module.
  const { env } = await import("cloudflare:workers");
  const limiter = (env as Partial<Env>).API_RATE_LIMITER;
  if (!limiter) return next();

  const ip = context.request.headers.get("cf-connecting-ip") ?? "unknown";
  const { success } = await limiter.limit({ key: ip });

  if (!success) {
    const response = json(
      { error: "rate_limited", retryAfter: RATE_LIMIT_PERIOD_SECONDS },
      429,
    );
    response.headers.set("retry-after", String(RATE_LIMIT_PERIOD_SECONDS));
    return response;
  }

  return next();
});
