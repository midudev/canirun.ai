import { expect, test, vi } from "bun:test";
import { protectLocalApi } from "../src/api-origin";

const protect = protectLocalApi(11435, "https://app.example.org", "test-only-key-for-origin");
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
  expect(() => protectLocalApi(11435, "*", "test-only-key-for-origin")).toThrow(/RUNAI_ALLOWED_ORIGINS/);
});

const untrusted: Record<string, string>[] = [{ origin: "null" }, { origin: "https://other.example.org" }, { host: "other.example.org" }];
test.each(untrusted)(
  "rejects untrusted requests before invoking the handler",
  async headers => {
    const handler = vi.fn(() => new Response());
    const response = await protect(handler)(new Request(url, { method: "POST", headers }));
    expect(response.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  },
);

test("authenticates API calls before invoking a handler and allows CORS preflight", async () => {
  const token = "test-only-not-a-real-key";
  const guard = protectLocalApi(11435, "", token);
  const handler = vi.fn(() => Response.json({ ok: true }));
  const endpoint = "http://localhost:11435/v1/models";
  const get = guard(handler);
  for (const authorization of ["", "Bearer invalid", token]) {
    const response = await get(new Request(endpoint, { headers: { authorization } }));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
    expect(await response.text()).not.toContain(token);
  }
  expect(handler).not.toHaveBeenCalled();
  const headers = { authorization: `Bearer ${token}` };
  expect((await get(new Request(endpoint, { headers }))).status).toBe(200);
  expect((await guard(() => new Response(null, { status: 204 }))(new Request(endpoint, { method: "OPTIONS" }))).status).toBe(204);
  expect(() => protectLocalApi(11435, "", "")).toThrow(/RUNAI_API_KEY/);
});
