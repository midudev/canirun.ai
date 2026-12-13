import { expect, test, vi } from "vitest";
import { protectLocalApi } from "../src/api-origin";

const protect = protectLocalApi(11435, "https://app.example.org");
const url = "http://localhost:11435/health";

test("native clients and same-origin requests work without wildcard CORS", async () => {
  const get = protect(() => Response.json({ ok: true }));
  const native = await get(new Request(url));
  expect(native.status).toBe(200);
  expect(native.headers.has("access-control-allow-origin")).toBe(false);
  const local = await get(new Request(url, { headers: { origin: new URL(url).origin } }));
  expect(local.headers.get("access-control-allow-origin")).toBe("http://localhost:11435");
});

test("only explicit browser origins receive preflight and response headers", async () => {
  const origin = "https://app.example.org";
  const request = new Request(url, { method: "OPTIONS", headers: { origin } });
  const result = await protect(() => new Response(null, { status: 204 }))(request);
  expect(result.headers.get("access-control-allow-origin")).toBe(origin);
  expect(result.headers.get("access-control-allow-methods")).toContain("POST");
  expect(result.headers.get("vary")).toBe("Origin");
  expect(() => protectLocalApi(11435, "*")).toThrow();
});

test.each([{ origin: "null" }, { origin: "https://other.example.org" }, { host: "other.example.org" }])(
  "rejects untrusted requests before invoking the handler",
  async headers => {
    const handler = vi.fn(() => new Response());
    const response = await protect(handler)(new Request(url, { method: "POST", headers }));
    expect(response.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  },
);
