import { describe, it, expect, vi, afterEach } from "vitest";
import { conditionExecutor, delayExecutor, switchExecutor, waitForInboundExecutor } from "../src/executors/logic";
import { httpExecutor } from "../src/executors/http";
import { aiExecutor } from "../src/executors/ai";
import { browserExecutor } from "../src/executors/browser";
import { dataExecutor } from "../src/executors/data";
import { chatInputExecutor, chatOutputExecutor } from "../src/executors/chat";
import { mediaExecutor } from "../src/executors/media";
import { webSearchExecutor } from "../src/executors/webSearch";
import type { ExecutorInput } from "../src/types";

const base = {
  nodeId: "n1",
  nodeType: "x",
  config: {},
  outputs: {},
  step: (async (_id: string, fn: () => Promise<unknown>) => fn()) as ExecutorInput["step"],
  log: () => {},
  signal: new AbortController().signal,
};

function input(partial: Partial<ExecutorInput>): ExecutorInput {
  return { ...base, ...partial } as ExecutorInput;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("conditionExecutor", () => {
  it("evaluates a schema and returns a boolean result", async () => {
    const out = await conditionExecutor(input({
      config: { conditions: { combinator: "and", conditions: [{ operator: { type: "number", operation: "lt" }, leftValue: 5, rightValue: 10 }] } },
    }));
    expect(out.result).toBe(true);
  });

  it("defaults to true when there are no conditions", async () => {
    const out = await conditionExecutor(input({ config: {} }));
    expect(out.result).toBe(true);
  });
});

describe("delayExecutor", () => {
  it("converts seconds to ms", async () => {
    const out = await delayExecutor(input({ config: { amount: 1, unit: "seconds" } }));
    expect(out.waitedMs).toBe(1000);
  });
  it("converts minutes to ms", async () => {
    const out = await delayExecutor(input({ config: { amount: 2, unit: "minutes" } }));
    expect(out.waitedMs).toBe(120_000);
  });
  it("defaults to seconds", async () => {
    const out = await delayExecutor(input({ config: { amount: 3 } }));
    expect(out.waitedMs).toBe(3000);
  });
});

describe("httpExecutor", () => {
  it("performs a fetch and returns parsed JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () => JSON.stringify({ hello: "world" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await httpExecutor(input({ config: { url: "https://api.example.com/x", method: "GET" } }));
    expect(out).toMatchObject({ status: 200, ok: true });
    expect(out.body).toEqual({ hello: "world" });
    expect(fetchMock).toHaveBeenCalledWith("https://api.example.com/x", expect.objectContaining({ method: "GET" }));
  });

  it("sends stringified JSON body for POST", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 201, ok: true, headers: new Headers(), text: async () => "" });
    vi.stubGlobal("fetch", fetchMock);
    await httpExecutor(input({ config: { url: "https://x", method: "POST", body: { a: 1 }, headers: { "content-type": "application/json" } } }));
    const [url, opts] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://x");
    expect(opts.body).toBe(JSON.stringify({ a: 1 }));
    expect(opts.headers).toEqual({ "content-type": "application/json" });
  });

  it("throws on invalid method", async () => {
    await expect(httpExecutor(input({ config: { url: "https://x", method: "TRACE" } }))).rejects.toThrow(/Unsupported HTTP method/);
  });

  it("throws when url is missing", async () => {
    await expect(httpExecutor(input({ config: {} }))).rejects.toThrow(/Missing required property/);
  });
});

describe("aiExecutor", () => {
  it("fails loudly without an adapter", async () => {
    await expect(aiExecutor(undefined)(input({ config: { operation: "generate" } }))).rejects.toThrow(/adapter not configured/i);
  });

  it("calls the adapter and returns text/usage", async () => {
    const gen = vi.fn().mockResolvedValue({ text: "hi", usage: { inputTokens: 3, outputTokens: 2 } });
    const out = await aiExecutor({ generate: gen })(input({ config: { operation: "reason", provider: "claude", model: "claude-x", prompt: "why", temperature: 0.2 } }));
    expect(out.text).toBe("hi");
    expect(gen).toHaveBeenCalledWith(expect.objectContaining({ provider: "claude", model: "claude-x", prompt: "why", temperature: 0.2 }));
  });
});

describe("browserExecutor", () => {
  it("fails loudly without an adapter", async () => {
    await expect(browserExecutor(undefined)(input({ config: { url: "https://x" } }))).rejects.toThrow(/adapter not configured/i);
  });

  it("navigates via adapter for goto", async () => {
    const nav = vi.fn().mockResolvedValue({ ok: true });
    const out = await browserExecutor({ navigate: nav } as never)(input({ config: { url: "https://x", action: "goto" } }));
    expect(out.ok).toBe(true);
    expect(nav).toHaveBeenCalled();
  });

  it("extracts via adapter for ai_extract", async () => {
    const ext = vi.fn().mockResolvedValue({ data: { price: 10 } });
    const out = await browserExecutor({ extract: ext })(input({ config: { url: "https://x", action: "ai_extract", prompt: "get price" } }));
    expect(out.data).toEqual({ price: 10 });
  });

  it("throws when url missing", async () => {
    await expect(browserExecutor(undefined)(input({ config: {} }))).rejects.toThrow(/Missing required property "url"/);
  });

  it("captures a screenshot via the adapter and returns the storage url", async () => {
    const shot = vi.fn().mockResolvedValue({
      data: new Uint8Array([1, 2, 3]).buffer,
      contentType: "image/png",
      url: "/media/media/i/s/screenshot.png",
    });
    const out = await browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }), screenshot: shot })(input({
      config: { url: "https://x", action: "screenshot", saveToStorage: true },
    }));
    expect(out.url).toContain("screenshot.png");
    expect(shot).toHaveBeenCalledWith(expect.objectContaining({ saveToStorage: true, url: "https://x" }));
  });

  it("fails loudly when screenshot is not implemented", async () => {
    await expect(
      browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }) } as never)(input({
        config: { url: "https://x", action: "screenshot", saveToStorage: true },
      })),
    ).rejects.toThrow(/no screenshot support/i);
  });
});

describe("dataExecutor", () => {
  it("stores via adapter", async () => {
    const store = vi.fn().mockResolvedValue({ id: "rec1" });
    const out = await dataExecutor({ store, query: async () => ({ rows: [] }) })(input({ config: { operation: "insert", table: "users", values: { v: 1 } } }));
    expect(out.id).toBe("rec1");
    expect(store).toHaveBeenCalledWith(expect.objectContaining({ operation: "insert", table: "users" }));
  });

  it("parses a JSON-string `values` before storing (raw JSON mode)", async () => {
    const store = vi.fn().mockResolvedValue({ id: "rec2" });
    await dataExecutor({ store, query: async () => ({ rows: [] }) })(input({
      config: { operation: "insert", table: "users", values: '{"status": 200, "title": "hello"}' },
    }));
    expect(store).toHaveBeenCalledWith(expect.objectContaining({ values: { status: 200, title: "hello" } }));
  });

  it("throws on invalid `values` instead of persisting literal text", async () => {
    const store = vi.fn();
    await expect(
      dataExecutor({ store, query: async () => ({ rows: [] }) })(input({
        config: { operation: "insert", table: "users", values: "x: 5; max-width: 400px; }" },
      })),
    ).rejects.toThrow(/must be valid JSON/);
    expect(store).not.toHaveBeenCalled();
  });

  it("passes an object `values` through unchanged", async () => {
    const store = vi.fn().mockResolvedValue({ id: "rec3" });
    const nested = { user: { name: "Alice", tags: ["a", "b"] }, count: 3 };
    await dataExecutor({ store, query: async () => ({ rows: [] }) })(input({
      config: { operation: "insert", table: "users", values: nested },
    }));
    expect(store).toHaveBeenCalledWith(expect.objectContaining({ values: nested }));
  });

  it("queries via adapter", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ a: 1 }] });
    const out = await dataExecutor({ store: async () => ({ id: "" }), query })(input({ config: { operation: "query", sql: "SELECT 1" } }));
    expect(out.rows).toEqual([{ a: 1 }]);
  });
  it("fails loudly without an adapter", async () => {
    await expect(dataExecutor(undefined)(input({ config: { operation: "select" } }))).rejects.toThrow(/adapter not configured/i);
  });
});

describe("chat executors", () => {
  it("chat_input yields channel + message", async () => {
    const out = await chatInputExecutor(input({ config: { channel: "web-chat", message: "hello" } }));
    expect(out).toMatchObject({ channel: "web-chat", message: "hello", sender: "User" });
  });

  it("chat_input prefers the run-input message over config", async () => {
    const out = await chatInputExecutor(input({
      config: { channel: "web-chat", message: "fallback" },
      input: { channel: "whatsapp", message: "inbound message" },
    }));
    expect(out).toMatchObject({ channel: "whatsapp", message: "inbound message" });
  });

  it("chat_output fails loudly without an adapter", async () => {
    await expect(chatOutputExecutor(undefined)(input({ config: { channel: "web-chat", text: "hi" } }))).rejects.toThrow(/adapter not configured/i);
  });

  it("chat_output sends via adapter", async () => {
    const send = vi.fn().mockResolvedValue({ messageId: "m1" });
    const out = await chatOutputExecutor({ send })(input({ config: { channel: "whatsapp", text: "reply" } }));
    expect(out.messageId).toBe("m1");
    expect(send).toHaveBeenCalledWith({ channel: "whatsapp", sessionId: undefined, text: "reply", media: undefined });
  });

  it("chat_output sends media attachments from a prior node url", async () => {
    const send = vi.fn().mockResolvedValue({ messageId: "m2" });
    const out = await chatOutputExecutor({ send })(input({
      config: { channel: "web-chat", text: "here you go", mediaUrl: "/media/media/i1/s1/shot.png", mediaType: "image/png" },
    }));
    expect(send).toHaveBeenCalledWith({
      channel: "web-chat",
      sessionId: undefined,
      text: "here you go",
      media: [{ url: "/media/media/i1/s1/shot.png", contentType: "image/png" }],
    });
    expect(out.media).toHaveLength(1);
  });

  it("chat_output falls back to the inbound message.session_id when globals lack a sessionId", async () => {
    const send = vi.fn().mockResolvedValue({ messageId: "m3", delivered: true });
    const out = await chatOutputExecutor({ send })(input({
      // No globals set + no config.sessionId — session must come from inbound payload.
      config: { channel: "web-chat", text: "reply" },
      input: { event_id: "e1", channel: "web-chat", message: { session_id: "09c54565-sess" } },
    }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ channel: "web-chat", sessionId: "09c54565-sess", text: "reply" }));
    expect(out).toMatchObject({ channel: "web-chat", delivered: true });
  });
});

describe("waitForInboundExecutor", () => {
  it("surfaces the inbound event's fields as output", async () => {
    const out = await waitForInboundExecutor(input({
      input: { event_id: "e1", channel: "web-chat", message: "cancel order 1042", payload: { approved: true }, timestamp: 1700000000000 },
    }));
    expect(out).toMatchObject({ event_id: "e1", channel: "web-chat", message: "cancel order 1042", timestamp: 1700000000000 });
    expect(out.payload).toEqual({ approved: true });
  });

  it("returns an empty object when no inbound event is present", async () => {
    expect(await waitForInboundExecutor(input({}))).toEqual({});
  });
});

describe("mediaExecutor", () => {
  it("fails loudly without an adapter", async () => {
    await expect(mediaExecutor(undefined)(input({ config: { operation: "put" } }))).rejects.toThrow(/adapter not configured/i);
  });

  it("puts bytes and returns a storage url/key", async () => {
    const put = vi.fn().mockResolvedValue({ key: "media/i/s/shot.png", url: "/media/media/i/s/shot.png", contentType: "image/png", size: 4 });
    const out = await mediaExecutor({ put, get: async () => null, delete: async () => ({ ok: true }) })(input({
      config: { operation: "put", fileName: "shot", contentType: "image/png", data: "\u0000\u0001\u0002\u0003" },
    }));
    expect(out).toMatchObject({ operation: "put", ok: true, key: "media/i/s/shot.png", contentType: "image/png" });
    expect(out.url).toContain("shot");
  });

  it("puts a bound object as JSON and merges key with fileName extension", async () => {
    const put = vi.fn().mockResolvedValue({ key: "media/i/s/report.txt", url: "/media/media/i/s/report.txt", contentType: "text/plain", size: 15 });
    const out = await mediaExecutor({ put, get: async () => null, delete: async () => ({ ok: true }) })(input({
      config: { operation: "put", key: "report", fileName: ".txt", data: { rows: [{ id: 1 }] } },
    }));
    expect(out).toMatchObject({ operation: "put", ok: true });
    // key (no extension) + fileName ".txt" -> "report.txt"
    expect(put).toHaveBeenCalledWith(expect.objectContaining({ key: "report.txt" }));
    // bound object data is JSON-stringified
    expect(put).toHaveBeenCalledWith(expect.objectContaining({ data: JSON.stringify({ rows: [{ id: 1 }] }) }));
  });

  it("gets bytes by key and decodes text", async () => {
    const bytes = new TextEncoder().encode('{"a":1}').buffer;
    const get = vi.fn().mockResolvedValue({ key: "media/i/s/x.json", data: bytes, contentType: "application/json" });
    const out = await mediaExecutor({ put: async () => ({ key: "", url: "", contentType: "", size: 0 }), get, delete: async () => ({ ok: true }) })(input({
      config: { operation: "get", key: "media/i/s/x.json" },
    }));
    expect(out).toMatchObject({ operation: "get", ok: true, found: true });
    expect(out.data).toEqual({ a: 1 });
  });

  it("reports not found for a missing key", async () => {
    const get = vi.fn().mockResolvedValue(null);
    const out = await mediaExecutor({ put: async () => ({ key: "", url: "", contentType: "", size: 0 }), get, delete: async () => ({ ok: true }) })(input({
      config: { operation: "get", key: "media/i/s/missing.png" },
    }));
    expect(out).toMatchObject({ operation: "get", ok: false, found: false });
  });
});

describe("switchExecutor", () => {
  it("returns the first matching case name", async () => {
    const out = await switchExecutor(input({
      nodeType: "switch",
      config: {
        cases: [
          { name: "approved", condition: { combinator: "and", options: {}, conditions: [
            { leftValue: 50, rightValue: 30, operator: { type: "number", operation: "gt" } },
          ] } },
          { name: "pending", condition: { combinator: "and", options: {}, conditions: [
            { leftValue: 10, rightValue: 99, operator: { type: "number", operation: "lt" } },
          ] } },
        ],
        default: "default",
      },
    }));
    expect(out.match).toBe("approved");
  });

  it("falls back to default when no case matches", async () => {
    const out = await switchExecutor(input({
      nodeType: "switch",
      config: {
        cases: [{ name: "approved", condition: { combinator: "and", options: {}, conditions: [
          { leftValue: 1, rightValue: 99, operator: { type: "number", operation: "gt" } },
        ] } }],
        default: "other",
      },
    }));
    expect(out.match).toBe("other");
  });
});

describe("webSearchExecutor", () => {
  it("normalizes brave results", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({ web: { results: [{ title: "T", url: "https://x.com", description: "D" }] } }),
    })) as unknown as typeof fetch;
    const out = await webSearchExecutor(fakeFetch)(input({
      config: { provider: "brave", query: "cats", count: 3, apiKey: "k" },
    }));
    const results = out.results as Array<{ title: string; url: string; snippet: string }>;
    expect(results.length).toBe(1);
    expect(results[0].title).toBe("T");
    expect(results[0].url).toBe("https://x.com");
  });

  it("returns empty when query is missing", async () => {
    const out = await webSearchExecutor((async () => ({ ok: true, json: async () => ({}) })) as unknown as typeof fetch)(
      input({ config: { provider: "brave" } }),
    );
    expect(out.error).toBe("missing query");
    expect(out.results).toEqual([]);
  });

  it("normalizes google results", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({ items: [{ title: "G", link: "https://g.com", snippet: "S" }] }),
    })) as unknown as typeof fetch;
    const out = await webSearchExecutor(fakeFetch)(input({
      config: { provider: "google", query: "cats", apiKey: "k", cx: "cx1", count: 3 },
    }));
    const results = out.results as Array<{ title: string; url: string; snippet: string }>;
    expect(results.length).toBe(1);
    expect(results[0].url).toBe("https://g.com");
  });
});
