import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { corsOptionsResponse, withCorsHeaders } from "../src/middleware/cors";

describe("cors middleware helpers", () => {
  it("preflight OPTIONS echoes the origin + credentials", () => {
    const res = corsOptionsResponse("http://localhost:5173");
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    expect(res.headers.get("vary")).toBe("Origin");
  });

  it("stamps headers on a normal (mutable) response in place", () => {
    const res = withCorsHeaders(new Response("ok", { status: 200 }), "http://localhost:5173");
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it("clones instead of crashing when the response headers are immutable (service-binding proxy)", () => {
    // A service-binding Response can't be socket-stubbed in Node, so emulate its
    // guard: a response whose Headers#set throws "Can't modify immutable headers".
    const immutable = {
      status: 202,
      statusText: "Accepted",
      body: null,
      headers: {
        set(): never {
          throw new TypeError("Can't modify immutable headers.");
        },
        get() {
          return null;
        },
        has() {
          return false;
        },
        [Symbol.iterator]() {
          return [][Symbol.iterator]();
        },
      },
    } as unknown as Response;
    const out = withCorsHeaders(immutable, "http://localhost:5173");
    expect(out.status).toBe(202);
    expect(out.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    expect(out.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it("middleware applies origin echo to a proxied raw Response", async () => {
    const app = new Hono();
    app.use("*", async (c, next) => {
      if (c.req.method === "OPTIONS") return corsOptionsResponse(c.req.header("Origin") ?? "*");
      let err: unknown;
      try {
        await next();
      } catch (e) {
        err = e;
      }
      if (c.res) c.res = withCorsHeaders(c.res, c.req.header("Origin"));
      if (err) throw err;
    });
    // Mimics the /chat/:session proxy: the route returns a Response that came from
    // an upstream service-binding fetch without touching its headers.
    app.post("/chat/:session", (c) => new Response("{\"ok\":true}", { status: 202 }));

    const res = await app.request("/chat/abc", {
      method: "POST",
      headers: { Origin: "http://localhost:5173", "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(202);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
  });
});