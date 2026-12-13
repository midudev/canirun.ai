import { createHash, timingSafeEqual } from "node:crypto";

type Handler = (request: Request) => Response | Promise<Response>;

// Native clients send no Origin. Reject browser requests before parsing or running inference.
export function protectLocalApi(port: number, configured = "", key?: string) {
  if (key !== undefined && !/^[!-~]{16,512}$/.test(key)) {
    throw new Error("RUNAI_API_KEY must contain 16–512 printable ASCII characters without spaces.");
  }
  const digest = (text: string) => createHash("sha256").update(text).digest();
  const expected = key && digest(`Bearer ${key}`);
  const local = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([...local].map(host => `http://${host}`));
  for (const raw of configured.split(",")) {
    const value = raw.trim();
    if (!value) continue;
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== value) {
      throw new Error("RUNAI_ALLOWED_ORIGINS requires exact HTTP(S) origins without paths.");
    }
    origins.add(value);
  }

  return (handler: Handler) => async (request: Request) => {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host") ?? new URL(request.url).host;
    if (!local.has(host.toLowerCase()) || (origin !== null && !origins.has(origin))) {
      return new Response("Forbidden", { status: 403, headers: { Vary: "Origin" } });
    }
    const authorized = !expected || request.method === "OPTIONS" ||
      timingSafeEqual(expected, digest(request.headers.get("authorization") ?? ""));
    const response = authorized ? await handler(request) : Response.json(
      { error: { message: "Invalid API key", type: "authentication_error" } },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
    );
    response.headers.set("Cache-Control", "no-store");
    response.headers.append("Vary", "Origin");
    if (origin) {
      response.headers.set("Access-Control-Allow-Origin", origin);
      if (request.method === "OPTIONS") {
        response.headers.set("Access-Control-Allow-Headers", "authorization,content-type");
        response.headers.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      }
    }
    return response;
  };
}
