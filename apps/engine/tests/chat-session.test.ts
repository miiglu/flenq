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