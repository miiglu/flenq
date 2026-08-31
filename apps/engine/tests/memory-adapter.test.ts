import { describe, it, expect, vi } from "vitest";
import { AgentMemoryStore, DoMemoryStore, memoryStore } from "../src/adapters/memory";
import type { AgentMemoryBinding, AgentMemoryProfile, MemoryDoBinding } from "../src/env";

function fakeKv(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    get: vi.fn(async (k: string, type?: string) => {
      const v = store.get(k);
      if (v == null) return null;
      return type === "json" ? JSON.parse(v) : v;
    }),
    put: vi.fn(async (k: string, v: string) => {
      store.set(k, v);
    }),
    delete: vi.fn(async (k: string) => {
      store.delete(k);
    }),
  } as unknown as KVNamespace & { store: Map<string, string> };
}

function fakeBinding() {
  const ingests: Array<{ name: string; messages?: unknown[]; sessionId?: string | null; content?: string }> = [];
  const profile = {
    ingest: vi.fn(async (messages: unknown[], options?: { sessionId?: string | null }) => {
      ingests.push({ name: "profile", messages, sessionId: options?.sessionId });
    }),
    recall: vi.fn(async (query: string) => {
      ingests.push({ name: "recall", content: query });
      return { count: 1, answer: `recalled:${query}`, candidates: [] };
    }),
    remember: vi.fn(async (memory: { content: string; sessionId?: string | null }) => {
      ingests.push({ name: "remember", content: memory.content, sessionId: memory.sessionId });
      return { id: "m1" };
    }),
  } as unknown as AgentMemoryProfile;
  const binding: AgentMemoryBinding = {
    getProfile: vi.fn(async (name: string) => {
      ingests.push({ name, messages: [] });
      return profile;
    }),
    deleteProfile: vi.fn(async () => {}),
  };
  return { binding, ingests };
}

describe("AgentMemoryStore", () => {
  it("stores and loads an ordered transcript in KV (no binding)", async () => {
    const kv = fakeKv();
    const store = new AgentMemoryStore(kv);
    await store.append("mem:alice", [{ role: "user", content: "hi" }]);
    await store.append("mem:alice", [{ role: "assistant", content: "hello" }]);
    const loaded = await store.load("mem:alice");
    expect(loaded).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
    ]);
    expect(kv.get).toHaveBeenCalled();
  });

  it("ingests into Agent Memory on append (semantic indexing)", async () => {
    const kv = fakeKv();
    const { binding, ingests } = fakeBinding();
    const store = new AgentMemoryStore(kv, binding);
    await store.append("mem:bob", [
      { role: "user", content: "I like tea" },
      { role: "assistant", content: "noted" },
    ]);
    // getProfile then ingest
    expect(binding.getProfile).toHaveBeenCalledWith("mem_bob");
    const ingestCall = ingests.find((i) => "messages" in i && (i as { messages?: unknown[] }).messages?.length);
    expect(ingestCall).toBeTruthy();
    expect((ingestCall as { sessionId?: string }).sessionId).toBe("mem:bob");
  });

  it("never throws when the binding errors (best-effort indexing)", async () => {
    const kv = fakeKv();
    const binding: AgentMemoryBinding = {
      getProfile: vi.fn(async () => {
        throw new Error("beta down");
      }),
      deleteProfile: vi.fn(async () => {}),
    };
    const store = new AgentMemoryStore(kv, binding);
    await expect(
      store.append("mem:carol", [{ role: "user", content: "x" }]),
    ).resolves.toBeUndefined();
    // transcript still persisted
    expect(await store.load("mem:carol")).toEqual([{ role: "user", content: "x" }]);
  });

  it("sanitizes profile names to [a-zA-Z0-9_-]<=100 chars", async () => {
    const kv = fakeKv();
    const { binding } = fakeBinding();
    const store = new AgentMemoryStore(kv, binding);
    const longKey = "mem:" + "a/b:c".repeat(50);
    await store.append(longKey, [{ role: "user", content: "y" }]);
    const calledName = (binding.getProfile as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(calledName).not.toContain(":");
    expect(calledName.length).toBeLessThanOrEqual(100);
  });

  it("recall returns the synthesized answer from Agent Memory (scoped by key)", async () => {
    const kv = fakeKv();
    const { binding, ingests } = fakeBinding();
    const store = new AgentMemoryStore(kv, binding);
    const answer = await store.recall("mem:dan", "what does dan like?");
    expect(answer).toBe("recalled:what does dan like?");
    const recallCall = ingests.find((i) => i.name === "recall");
    expect(recallCall?.content).toBe("what does dan like?");
  });

  it("recall returns empty string when the binding is absent", async () => {
    const kv = fakeKv();
    const store = new AgentMemoryStore(kv);
    expect(await store.recall("mem:x", "q")).toBe("");
  });

  it("scopes profile + transcript by agentId (multi-tenant isolation)", async () => {
    const kv = fakeKv();
    const { binding } = fakeBinding();
    const store = new AgentMemoryStore(kv, binding, "agent-123");
    await store.append("mem:bob", [{ role: "user", content: "hi" }]);
    // profile name prefixed with the scope, sanitized
    const calledName = (binding.getProfile as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(calledName).toBe("agent-123__mem_bob");
    // transcript KV key also scoped; load returns the scoped write
    expect(await store.load("mem:bob")).toEqual([{ role: "user", content: "hi" }]);
    // a different agent gets a different profile (no cross-tenant leak)
    const other = new AgentMemoryStore(kv, binding, "agent-999");
    await other.append("mem:bob", [{ role: "user", content: "x" }]);
    expect((binding.getProfile as ReturnType<typeof vi.fn>).mock.calls[1][0]).toBe("agent-999__mem_bob");
  });

  it("remember stores an explicit fact via Agent Memory", async () => {
    const kv = fakeKv();
    const { binding, ingests } = fakeBinding();
    const store = new AgentMemoryStore(kv, binding);
    await store.remember("mem:dan", "Dan prefers tea over coffee.");
    const rememberCall = ingests.find((i) => i.name === "remember");
    expect(rememberCall?.content).toBe("Dan prefers tea over coffee.");
    expect(rememberCall?.sessionId).toBe("mem:dan");
  });

  it("recall/remember are best-effort when the binding errors", async () => {
    const kv = fakeKv();
    const binding: AgentMemoryBinding = {
      getProfile: vi.fn(async () => {
        throw new Error("beta down");
      }),
      deleteProfile: vi.fn(async () => {}),
    };
    const store = new AgentMemoryStore(kv, binding);
    await expect(store.remember("mem:x", "fact")).resolves.toBeUndefined();
    expect(await store.recall("mem:x", "q")).toBe("");
  });
});

describe("DoMemoryStore (our MemoryDO + Vectorize default)", () => {
  function fakeMemoryDo() {
    const recall = vi.fn(async (req: { scope: string; query: string }) => ({
      answer: `recalled:${req.scope}:${req.query}`,
      count: 1,
      hits: [],
    }));
    const remember = vi.fn(async (req: { scope: string; content: string }) => ({ id: 1, inserted: true }));
    const mirrorTurns = vi.fn(async (req: unknown) => ({ queued: 1, totalBuffered: 1 }));
    const stub = {
      recall,
      remember,
      mirrorTurns,
      list: vi.fn(async () => ({ rows: [] })),
      remove: vi.fn(async () => ({ removed: 0 })),
    };
    const idFromName = vi.fn((name: string) => ({ tag: `id:${name}` }));
    const get = vi.fn(() => stub);
    const binding = { idFromName, get } as unknown as MemoryDoBinding;
    return { binding, stub, recall, remember, mirrorTurns, idFromName };
  }

  it("keeps the transcript in KV (inherited load/append)", async () => {
    const kv = fakeKv();
    const store = new DoMemoryStore(kv);
    await store.append("mem:alice", [{ role: "user", content: "hi" }]);
    expect(await store.load("mem:alice")).toEqual([{ role: "user", content: "hi" }]);
  });

  it("recall delegates to the per-agent MemoryDO, stripping the `mem:` prefix", async () => {
    const kv = fakeKv();
    const { binding, recall, idFromName } = fakeMemoryDo();
    const store = new DoMemoryStore(kv, binding, "agent-123");
    const answer = await store.recall("mem:alice", "what does alice like?");
    expect(answer).toBe("recalled:alice:what does alice like?");
    expect(idFromName).toHaveBeenCalledWith("agent-123");
    expect(recall).toHaveBeenCalledWith({
      agentId: "agent-123",
      scope: "alice",
      query: "what does alice like?",
    });
  });

  it("remember stores an explicit fact via the MemoryDO", async () => {
    const kv = fakeKv();
    const { binding, remember } = fakeMemoryDo();
    const store = new DoMemoryStore(kv, binding, "agent-123");
    await store.remember("mem:alice", "Alice is vegan.");
    expect(remember).toHaveBeenCalledWith({ agentId: "agent-123", scope: "alice", content: "Alice is vegan." });
  });

  it("append mirrors turns to the MemoryDO AND keeps the KV transcript", async () => {
    const kv = fakeKv();
    const { binding, mirrorTurns, idFromName } = fakeMemoryDo();
    const store = new DoMemoryStore(kv, binding, "agent-123");
    const turns = [
      { role: "user" as const, content: "I prefer tea" },
      { role: "assistant" as const, content: "noted" },
    ];
    await store.append("mem:alice", turns);
    // exact transcript persists in KV (verbatim source of truth)
    expect(await store.load("mem:alice")).toEqual(turns);
    // plus the idle-extraction mirror to the MemoryDO
    expect(idFromName).toHaveBeenCalledWith("agent-123");
    expect(mirrorTurns).toHaveBeenCalledWith({
      agentId: "agent-123",
      scope: "alice",
      sessionId: "mem:alice",
      turns,
    });
  });

  it("append mirroring is best-effort when the DO errors (transcript survives)", async () => {
    const kv = fakeKv();
    const binding = {
      idFromName: (name: string) => ({ tag: `id:${name}` }),
      get: () => ({
        mirrorTurns: async () => { throw new Error("DO down"); },
        recall: async () => ({ answer: "", count: 0, hits: [] }),
        remember: async () => ({ id: 1, inserted: true }),
      }),
    } as unknown as MemoryDoBinding;
    const store = new DoMemoryStore(kv, binding, "agent-123");
    await expect(
      store.append("mem:alice", [{ role: "user", content: "hi" }]),
    ).resolves.toBeUndefined();
    expect(await store.load("mem:alice")).toEqual([{ role: "user", content: "hi" }]);
  });

  it("recall/remember are no-ops and never throw without a binding", async () => {
    const kv = fakeKv();
    const store = new DoMemoryStore(kv);
    expect(await store.recall("mem:x", "q")).toBe("");
    await expect(store.remember("mem:x", "fact")).resolves.toBeUndefined();
  });

  it("recall/remember are best-effort when the DO errors", async () => {
    const kv = fakeKv();
    const binding = {
      idFromName: (name: string) => ({ tag: `id:${name}` }),
      get: () => ({ recall: async () => { throw new Error("DO down"); }, remember: async () => { throw new Error("DO down"); } }),
    } as unknown as MemoryDoBinding;
    const store = new DoMemoryStore(kv, binding, "agent-123");
    expect(await store.recall("mem:x", "q")).toBe("");
    await expect(store.remember("mem:x", "f")).resolves.toBeUndefined();
  });
});

describe("memoryStore factory cascade", () => {
  it("prefers the managed Agent Memory binding when MEMORY is bound", () => {
    const { binding } = fakeBinding();
    const kv = fakeKv() as unknown as KVNamespace;
    const memDo = { idFromName: () => ({ tag: "id" }), get: vi.fn() } as unknown as MemoryDoBinding;
    const store = memoryStore({ SESSION_STATE: kv, MEMORY: binding, MEMORY_DO: memDo }, "agent-1");
    expect(store).toBeInstanceOf(AgentMemoryStore);
  });

  it("falls back to DoMemoryStore (our MemoryDO + Vectorize) when only MEMORY_DO is bound", () => {
    const kv = fakeKv() as unknown as KVNamespace;
    const memDo = fakeMemoryDoBinding();
    const store = memoryStore({ SESSION_STATE: kv, MEMORY_DO: memDo }, "agent-1");
    expect(store).toBeInstanceOf(DoMemoryStore);
  });

  it("degrades to KV-only transcript (AgentMemoryStore, no binding)", () => {
    const kv = fakeKv() as unknown as KVNamespace;
    const store = memoryStore({ SESSION_STATE: kv }, "agent-1");
    expect(store).toBeInstanceOf(AgentMemoryStore);
    expect((store as AgentMemoryStore).recall).toBeDefined();
  });
});

function fakeMemoryDoBinding() {
  return {
    idFromName: (name: string) => ({ tag: `id:${name}` }),
    get: () => ({
      recall: async () => ({ answer: "", count: 0, hits: [] }),
      remember: async () => ({ id: 1, inserted: true }),
      mirrorTurns: async () => ({ queued: 0, totalBuffered: 0 }),
      list: async () => ({ rows: [] }),
      remove: async () => ({ removed: 0 }),
    }),
  } as unknown as MemoryDoBinding;
}
