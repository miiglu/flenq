import { describe, it, expect, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import type { SqlLike } from "../src/adapters/platform-store";
import {
  buildRecallAnswer,
  countMemoriesSql,
  deleteMemorySql,
  embedTexts,
  ensureMemorySchemaSql,
  escapeLike,
  hydrateByIdsSql,
  insertMemorySql,
  keywordRecallSql,
  listAgentMemoriesSql,
  listMemoriesSql,
  rankRowsById,
  recallRowsToHits,
  semanticRecallSql,
  tokenize,
  type SemanticIndex,
  type Embeddings,
} from "../src/adapters/memory-core";

/** Real SQLite (node:sqlite) behind the `SqlLike` surface — same schema/exec path as DO SQLite. */
function sqliteLike(): SqlLike {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...params: unknown[]) {
      const stmt = db.prepare(query);
      const rows = stmt.all(...(params as never[]));
      return { toArray: () => rows as Array<Record<string, unknown>> };
    },
  };
}

const now = (i: number | string) => `2026-08-31T00:00:${String(i).padStart(2, "0")}.000Z`;

describe("memory-core SQL (schema, insert, list, delete)", () => {
  it("creates the schema idempotently", () => {
    const sql = sqliteLike();
    expect(() => ensureMemorySchemaSql(sql)).not.toThrow();
    expect(() => ensureMemorySchemaSql(sql)).not.toThrow();
  });

  it("inserts a row and returns its id", () => {
    const sql = sqliteLike();
    const res = insertMemorySql(sql, {
      agentId: "agent-1",
      scope: "alice",
      content: "Alice prefers tea.",
      contentHash: "h1",
      createdAt: now("01"),
    });
    expect(res.inserted).toBe(true);
    expect(res.id).toBeGreaterThan(0);
    // readable back via list
    const rows = listMemoriesSql(sql, { scope: "alice" });
    expect(rows).toHaveLength(1);
    expect(rows[0].content).toBe("Alice prefers tea.");
    expect(rows[0].agentId).toBe("agent-1");
  });

  it("dedupes by content hash (same content is not inserted twice)", () => {
    const sql = sqliteLike();
    const a = insertMemorySql(sql, { agentId: "agent-1", scope: "alice", content: "X", contentHash: "h1", createdAt: now("01") });
    const b = insertMemorySql(sql, { agentId: "agent-1", scope: "alice", content: "X", contentHash: "h1", createdAt: now("02") });
    expect(a.inserted).toBe(true);
    expect(b.inserted).toBe(false);
    expect(b.id).toBe(a.id);
    expect(countMemoriesSql(sql, { scope: "alice" })).toBe(1);
  });

  it("scopes rows per memory scope and per agent", () => {
    const sql = sqliteLike();
    insertMemorySql(sql, { agentId: "agent-1", scope: "alice", content: "A1", contentHash: "h1", createdAt: now("01") });
    insertMemorySql(sql, { agentId: "agent-1", scope: "bob", content: "B1", contentHash: "h2", createdAt: now("01") });
    insertMemorySql(sql, { agentId: "agent-2", scope: "alice", content: "A2", contentHash: "h3", createdAt: now("01") });
    expect(listMemoriesSql(sql, { scope: "alice" }).map((r) => r.content)).toEqual(["A2", "A1"]);
    expect(listAgentMemoriesSql(sql, { agentId: "agent-1" }).map((r) => r.content)).toEqual(["B1", "A1"]);
    expect(countMemoriesSql(sql, { scope: "bob" })).toBe(1);
  });

  it("lists newest-first with limit/offset", () => {
    const sql = sqliteLike();
    for (let i = 1; i <= 5; i++) {
      insertMemorySql(sql, { agentId: "agent-1", scope: "s", content: `m${i}`, contentHash: `h${i}`, createdAt: now(i) });
    }
    const page = listMemoriesSql(sql, { scope: "s", limit: 2, offset: 1 });
    expect(page.map((r) => r.content)).toEqual(["m4", "m3"]);
  });

  it("hydrates by id and re-ranks to the requested order (drops missing ids)", () => {
    const sql = sqliteLike();
    const a = insertMemorySql(sql, { agentId: "agent-1", scope: "s", content: "a", contentHash: "ha", createdAt: now("01") });
    const c = insertMemorySql(sql, { agentId: "agent-1", scope: "s", content: "c", contentHash: "hc", createdAt: now("02") });
    const ranked = rankRowsById(hydrateByIdsSql(sql, [c.id, 9999, a.id]), [c.id, 9999, a.id]);
    expect(ranked.map((r) => r.content)).toEqual(["c", "a"]);
    expect(ranked).toHaveLength(2);
  });

  it("deletes by ids", () => {
    const sql = sqliteLike();
    const a = insertMemorySql(sql, { agentId: "agent-1", scope: "s", content: "a", contentHash: "ha", createdAt: now("01") });
    insertMemorySql(sql, { agentId: "agent-1", scope: "s", content: "b", contentHash: "hb", createdAt: now("02") });
    deleteMemorySql(sql, { ids: [a.id] });
    expect(listMemoriesSql(sql, { scope: "s" }).map((r) => r.content)).toEqual(["b"]);
  });
});

describe("keyword recall + tokenization", () => {
  it("tokenizes: lowercase, split, ≥2 chars, dedupe, capped", () => {
    expect(tokenize("Alice likes TEA and tea!!")).toEqual(["alice", "likes", "tea", "and"]);
    expect(tokenize("a b !!!")).toEqual([]);
  });

  it("escapes LIKE wildcards so terms match literally", () => {
    expect(escapeLike("100%_\\x")).toBe("100\\%\\_\\\\x");
  });

  it("matches all terms (AND) on content, newest-first", () => {
    const sql = sqliteLike();
    insertMemorySql(sql, { agentId: "a", scope: "s", content: "Alice prefers tea and cake.", contentHash: "h1", createdAt: now("01") });
    insertMemorySql(sql, { agentId: "a", scope: "s", content: "Bob likes coffee.", contentHash: "h2", createdAt: now("02") });
    insertMemorySql(sql, { agentId: "a", scope: "s", content: "Alice moved to Berlin.", contentHash: "h3", createdAt: now("03") });
    const rows = keywordRecallSql(sql, { scope: "s", terms: ["alice", "tea"], limit: 5 });
    expect(rows.map((r) => r.content)).toEqual(["Alice prefers tea and cake."]);
  });

  it("is scoped (other scopes don't leak) and empty terms return nothing", () => {
    const sql = sqliteLike();
    insertMemorySql(sql, { agentId: "a", scope: "s1", content: "Alice prefers tea.", contentHash: "h1", createdAt: now("01") });
    expect(keywordRecallSql(sql, { scope: "s2", terms: ["alice"], limit: 5 })).toHaveLength(0);
    expect(keywordRecallSql(sql, { scope: "s1", terms: [], limit: 5 })).toHaveLength(0);
  });
});

describe("embeddings + vector recall", () => {
  it("normalizes Workers AI output shapes ({embedding:[]} and number[]) and empty", async () => {
    const ai = {
      run: vi.fn(async () => ({ data: [{ embedding: [1, 2] }, { embedding: [3, 4] }] })),
    };
    expect(await embedTexts(ai as never, ["a", "b"])).toEqual([[1, 2], [3, 4]]);
    const ai2 = { run: vi.fn(async () => ({ data: [[5, 6]] })) };
    expect(await embedTexts(ai2 as never, ["a"])).toEqual([[5, 6]]);
    const ai3 = { run: vi.fn(async () => ({})) };
    expect(await embedTexts(ai3 as never, ["a"])).toEqual([]);
  });

  function fakeDeep() {
    const embed: Embeddings = {
      embed: vi.fn(async (texts: string[]) => texts.map((t) => [t.length])),
    };
    const index: SemanticIndex = {
      query: vi.fn(async () => [
        { id: "3", score: 0.95 },
        { id: "1", score: 0.8 },
      ]),
    };
    return { embed, index };
  }

  it("embeds query → vector top-K → hydrates from SQLite in index rank order", async () => {
    const sql = sqliteLike();
    const a = insertMemorySql(sql, { agentId: "a", scope: "s", content: "mem one", contentHash: "h1", createdAt: now("01") });
    insertMemorySql(sql, { agentId: "a", scope: "s", content: "mem two", contentHash: "h2", createdAt: now("02") });
    const c = insertMemorySql(sql, { agentId: "a", scope: "s", content: "mem three", contentHash: "h3", createdAt: now("03") });
    const { embed, index } = fakeDeep();
    const rows = await semanticRecallSql(
      sql,
      { agentId: "a", scope: "s", query: "remember?", topK: 5 },
      { embed, index },
    );
    expect(rows.map((r) => r.content)).toEqual(["mem three", "mem one"]);
    expect(index.query).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({
        topK: 5,
        filter: { agentId: "a", scope: "s" },
      }),
    );
    expect(embed.embed).toHaveBeenCalledWith(["remember?"]);
    expect(a.id).not.toBe(c.id); // sanity
  });

  it("returns [] when embeddings/index absent or query empty", async () => {
    const sql = sqliteLike();
    expect(await semanticRecallSql(sql, { agentId: "a", scope: "s", query: "q", topK: 5 }, {})).toEqual([]);
    expect(await semanticRecallSql(sql, { agentId: "a", scope: "s", query: "", topK: 5 }, { embed: { embed: async () => [] }, index: { query: async () => [] } })).toEqual([]);
  });

  it("falls back to [] when the index errors or returns nothing", async () => {
    const sql = sqliteLike();
    const index: SemanticIndex = { query: async () => { throw new Error("vector down"); } };
    expect(await semanticRecallSql(sql, { agentId: "a", scope: "s", query: "q", topK: 5 }, { embed: { embed: async () => [[1]] }, index })).toEqual([]);
    const empty: SemanticIndex = { query: async () => [] };
    expect(await semanticRecallSql(sql, { agentId: "a", scope: "s", query: "q", topK: 5 }, { embed: { embed: async () => [[1]] }, index: empty })).toEqual([]);
  });
});

describe("answer formatting", () => {
  it("renders bullets and trims content; empty hits → empty string", () => {
    expect(buildRecallAnswer([{ id: 1, content: "  Alice likes tea. ", score: null }])).toBe("- Alice likes tea.");
    expect(buildRecallAnswer([])).toBe("");
  });

  it("maps rows to hits with optional scores", () => {
    const hits = recallRowsToHits(
      [{ id: 1, scope: "s", agentId: "a", content: "x", kind: "fact", sessionId: null, createdAt: "", updatedAt: "" }],
      { 1: 0.9 },
    );
    expect(hits).toEqual([{ id: 1, content: "x", score: 0.9 }]);
  });
});