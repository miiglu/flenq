import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearConnectionCache, apiConnectionResolver } from "../src/connection";
import { makeEnv } from "./helpers";

function apiResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const RESOLVE = { instanceId: "inst-1", botToken: "123:ABC", webhookSecret: "sec_1" };

describe("apiConnectionResolver", () => {
  beforeEach(() => clearConnectionCache());
  afterEach(() => clearConnectionCache());

  it("resolves connection + secrets over the internal route", async () => {
    const fetch = vi.fn().mockResolvedValue(apiResponse(RESOLVE));
    const env = makeEnv({ API: { fetch } });
    const conn = await apiConnectionResolver(env).resolve("c1");
    expect(conn?.instanceId).toBe("inst-1");
    expect(conn?.botToken).toBe("123:ABC");
    expect(conn?.webhookSecret).toBe("sec_1");
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api/internal/connectors/telegram/resolve");
    expect(init.body).toContain('"connectionId":"c1"');
    expect((init.headers as Record<string, string>)["x-flenq-internal-token"]).toBe("dev-flenq-internal-token");
  });

  it("returns null on 404 and caches so the API is not hammered", async () => {
    const fetch = vi.fn().mockResolvedValue(apiResponse({ error: "not found" }, 404));
    const env = makeEnv({ API: { fetch } });
    const resolver = apiConnectionResolver(env);
    expect(await resolver.resolve("missing")).toBeNull();
    expect(await resolver.resolve("missing")).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("returns null on non-ok responses and network errors", async () => {
    const boom = makeEnv({ API: { fetch: vi.fn().mockResolvedValue(apiResponse({}, 500)) } });
    expect(await apiConnectionResolver(boom).resolve("c1")).toBeNull();

    const thrower = makeEnv({ API: { fetch: vi.fn().mockRejectedValue(new Error("down")) } });
    expect(await apiConnectionResolver(thrower).resolve("c1")).toBeNull();
  });

  it("nulls out when the connector has no API binding", async () => {
    const env = makeEnv({ API: undefined } as never);
    expect(await apiConnectionResolver(env).resolve("c1")).toBeNull();
  });

  it("tolerates a wire-only connection (no instance/token yet)", async () => {
    const env = makeEnv({ API: { fetch: vi.fn().mockResolvedValue(apiResponse({ connectionId: "c1" })) } });
    const conn = await apiConnectionResolver(env).resolve("c1");
    expect(conn?.connectionId).toBe("c1");
    expect(conn?.instanceId).toBeUndefined();
    expect(conn?.botToken).toBeUndefined();
  });
});