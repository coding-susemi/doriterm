import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { mountOwnerRoutes } from "./owner-routes.ts";

const TOKEN = "dashboard-cors-route-token-0123456789";

function createTestApp() {
  const app = new Hono();
  mountOwnerRoutes(app, {
    token: TOKEN,
    dashboardBootstrap: {
      bootstrap: () => ({
        ok: true,
        hostId: "host-1",
        hostKey: "key-1",
        e2eePath: "/v1/e2ee",
        stream: "dashboard",
      }),
    },
    dashboardSources: {
      list: () => [],
      register: () => ({ ok: true, source: { id: "omo", rootDir: "/tmp/omo", canonicalRoot: "/tmp/omo" } }),
    },
  });
  return app;
}

describe("dashboard loopback CORS for desktop and local web origins", () => {
  for (const origin of ["app://doriface", "http://127.0.0.1:42361", "http://localhost:5173"]) {
    for (const path of ["/v1/dashboard/bootstrap", "/v1/dashboard/sources"]) {
      test(`allows preflight and POST headers for ${origin} on ${path}`, async () => {
        const app = createTestApp();
        const preflight = await app.request(path, { method: "OPTIONS", headers: { origin } });
        expect(preflight.status).toBe(204);
        expect(preflight.headers.get("access-control-allow-origin")).toBe(origin);
        expect(preflight.headers.get("access-control-allow-headers")).toContain("authorization");

        const authed = await app.request(path, {
          method: "POST",
          headers: { origin, authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
          body: "{}",
        });
        expect(authed.status).toBe(200);
        expect(authed.headers.get("access-control-allow-origin")).toBe(origin);

        const unauthed = await app.request(path, {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: "{}",
        });
        expect(unauthed.status).toBe(401);
        expect(unauthed.headers.get("access-control-allow-origin")).toBe(origin);
      });
    }
  }

  test("omits access-control-allow-origin for untrusted origins", async () => {
    const app = createTestApp();
    const evilOrigin = "https://evil.example";
    const preflight = await app.request("/v1/dashboard/bootstrap", {
      method: "OPTIONS",
      headers: { origin: evilOrigin },
    });
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();

    const post = await app.request("/v1/dashboard/bootstrap", {
      method: "POST",
      headers: { origin: evilOrigin, authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: "{}",
    });
    expect(post.headers.get("access-control-allow-origin")).toBeNull();
  });
});
