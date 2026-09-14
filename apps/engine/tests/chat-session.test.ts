import { describe, it, expect } from "vitest";
import { ChatSession } from "../src/durable/chat-session";

function fakeState() {
  const map = new Map<string, unknown>();
  const ctx = {
    storage: {
      get: async (k: string) => map.get(k),
      put: async (k: string, v: unknown) => {
        map.set(k, v);
      },
      delete: async (k: string) => {
        map.delete(k);
      },
    },
    getWebSockets: () => [],
    setWebSocketAutoResponse: () => {},
  };
  return ctx;
}

describe("ChatSession handoff decision mailbox", () => {
  it("stores a decision; getHandoffDecision reads and clears it", async () => {
    const ctx = fakeState() as never;
    const session = new ChatSession(ctx, {} as never);
    await session.setHandoffDecision("approve", "chat");
    const d = await session.getHandoffDecision();
    expect(d?.action).toBe("approve");
    expect(d?.source).toBe("chat");
    expect(typeof d?.at).toBe("number");
    // Read-and-clear: consumed exactly once.
    expect(await session.getHandoffDecision()).toBeUndefined();
  });

  it("clearHandoffDecision wipes a stale decision before a new handoff", async () => {
    const ctx = fakeState() as never;
    const session = new ChatSession(ctx, {} as never);
    await session.setHandoffDecision("deny");
    await session.clearHandoffDecision();
    expect(await session.getHandoffDecision()).toBeUndefined();
  });

  it("the latest decision overwrites the previous one", async () => {
    const ctx = fakeState() as never;
    const session = new ChatSession(ctx, {} as never);
    await session.setHandoffDecision("approve");
    await session.setHandoffDecision("deny");
    const d = await session.getHandoffDecision();
    expect(d?.action).toBe("deny");
  });
});

describe("ChatSession cancel flag (spec §8 Send→Stop)", () => {
  it("cancelRequested reflects a set flag and survives multiple reads", async () => {
    const map = new Map<string, unknown>();
    const ctx = {
      storage: {
        get: async (k: string) => map.get(k),
        put: async (k: string, v: unknown) => {
          map.set(k, v);
        },
        delete: async (k: string) => {
          map.delete(k);
        },
      },
      getWebSockets: () => [],
      setWebSocketAutoResponse: () => {},
    };
    const session = new ChatSession(ctx as never, {} as never);
    expect(await session.cancelRequested()).toBe(false);
    map.set("cancel_requested", true);
    expect(await session.cancelRequested()).toBe(true);
    expect(await session.cancelRequested()).toBe(true);
    await session.clearCancelRequested();
    expect(await session.cancelRequested()).toBe(false);
  });

  it("stoppedByUser messages persist the flag in history", async () => {
    const ctx = fakeState() as never;
    const session = new ChatSession(ctx, {} as never);
    await session.send({ type: "message", text: "partial", stoppedByUser: true });
    const hist = (await session.history()) as Array<{ stoppedByUser?: boolean }>;
    expect(hist).toHaveLength(1);
    expect(hist[0]!.stoppedByUser).toBe(true);
    // A normal (complete) message never carries the flag.
    await session.send({ type: "message", text: "full" });
    const after = (await session.history()) as Array<{ stoppedByUser?: boolean }>;
    expect(after[1]!.stoppedByUser).toBeUndefined();
  });
});

describe("ChatSession persisted tool cards (spec §4.5)", () => {
  function ctxWithMap() {
    const map = new Map<string, unknown>();
    const ctx = {
      storage: {
        get: async (k: string) => map.get(k),
        put: async (k: string, v: unknown) => {
          map.set(k, v);
        },
        delete: async (k: string) => {
          map.delete(k);
        },
      },
      getWebSockets: () => [],
      setWebSocketAutoResponse: () => {},
    };
    return { ctx, map };
  }

  it("persists tool events separately from the transcript, updating by id", async () => {
    const { ctx, map } = ctxWithMap();
    const session = new ChatSession(ctx as never, {} as never);
    await session.send({ type: "tool", id: "web_search-0-0", name: "web_search", args: { q: "hi" }, status: "running" });
    await session.send({ type: "tool", id: "web_search-0-0", name: "web_search", args: { q: "hi" }, status: "ok", summary: "2 results" });
    const tools = map.get("tools") as Array<{ id: string; status: string; summary?: string }>;
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ id: "web_search-0-0", status: "ok", summary: "2 results" });
    // Tools never leak into the message transcript.
    expect((map.get("history") as unknown[] ?? [])).toHaveLength(0);
  });

  it("errors and multiple tools persist, same as live fails", async () => {
    const { ctx, map } = ctxWithMap();
    const session = new ChatSession(ctx as never, {} as never);
    await session.send({ type: "tool", id: "http_request-1-0", name: "http_request", status: "error", error: "boom" });
    await session.send({ type: "tool", id: "search-0-0", name: "web_search", status: "ok" });
    const tools = map.get("tools") as Array<{ id: string; status: string; error?: string }>;
    expect(tools).toHaveLength(2);
    expect(tools.find((t) => t.id === "http_request-1-0")).toMatchObject({ status: "error", error: "boom" });
    expect(tools.find((t) => t.id === "search-0-0")).toMatchObject({ status: "ok" });
  });

  it("caps persisted tools at 100", async () => {
    const { ctx, map } = ctxWithMap();
    const session = new ChatSession(ctx as never, {} as never);
    for (let i = 0; i < 105; i++) {
      await session.send({ type: "tool", id: `t-${i}`, name: "x", status: "ok" });
    }
    const tools = map.get("tools") as unknown[];
    expect(tools).toHaveLength(100);
  });
});