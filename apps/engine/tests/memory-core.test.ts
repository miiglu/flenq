import { describe, it, expect, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import type { SqlLike } from "../src/adapters/platform-store";
import {
  MEMORY_EXTRACT_CHAR_BUDGET,
  MEMORY_EXTRACT_MAX_ITEMS,
  buildExtractionPrompt,
  buildRecallAnswer,
  countMemoriesSql,
  countTurnsSql,
  deleteMemorySql,
  deleteTurnsSql,
  embedTexts,
  ensureMemorySchemaSql,
  escapeLike,
  hydrateByIdsSql,
  insertMemorySql,
  insertTurnSql,
  keywordRecallSql,
  listAgentMemoriesSql,
  listMemoriesSql,
  llmResponseText,
  parseExtraction,
  pendingTurnsSql,
  rankRowsById,
  recallRowsToHits,
  semanticRecallSql,
  tokenize,
  trimTranscript,
  type Embeddings,
  type MemoryRow,
  type SemanticIndex,
} from "../src/adapters/memory-core";

/** Real SQLite (node:sqlite) behind the `SqlLike` surface — same schema/exec path as DO SQLite.
 *  Multi-statement DDL (the schema batch) runs via `db.exec`; row-returning queries go through
 *  `prepare` (which executes only a single statement) with bound params. */
function sqliteLike(): SqlLike {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...params: unknown[]) {
      if (params.length === 0 && query.includes(";") && !/^\s*(select|pragma)/i.test(query)) {
        db.exec(query);
        return { toArray: () => [] };
      }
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
      [mkRow("s", "a", "x")],
      { 1: 0.9 },
    );
    expect(hits).toEqual([{ id: 1, content: "x", score: 0.9 }]);
  });
});

function mkRow(scope: string, agentId: string, content: string): MemoryRow {
  return {
    id: 1,
    scope,
    agentId,
    content,
    kind: "fact",
    sessionId: null,
    topic: null,
    supersededAt: null,
    createdAt: "",
    updatedAt: "",
  };
}

describe("schema v2 (topic/superseded_at + turns buffer, idempotent)", () => {
  it("adds v2 columns and the turns table; running twice is a no-op", () => {
    const sql = sqliteLike();
    ensureMemorySchemaSql(sql);
    ensureMemorySchemaSql(sql);
    const cols = sql
      .exec("SELECT name FROM pragma_table_info('memories')")
      .toArray()
      .map((c) => String(c.name));
    expect(cols).toEqual(expect.arrayContaining(["topic", "superseded_at"]));
    const tables = sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map((r) => String(r.name));
    expect(tables).toContain("turns");
  });

  it("upgrades an existing v1 table (missing topic/superseded_at) in place", () => {
    const db = new DatabaseSync(":memory:");
    const sql: SqlLike = {
      exec(query: string, ...params: unknown[]) {
        if (params.length === 0 && query.includes(";") && !/^\s*(select|pragma)/i.test(query)) {
          db.exec(query);
          return { toArray: () => [] };
        }
        const stmt = db.prepare(query);
        const rows = stmt.all(...(params as never[]));
        return { toArray: () => rows as Array<Record<string, unknown>> };
      },
    };
    db.exec(`CREATE TABLE memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL, agent_id TEXT NOT NULL, content TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'fact', session_id TEXT,
      content_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`);
    ensureMemorySchemaSql(sql);
    const cols = sql.exec("SELECT name FROM pragma_table_info('memories')").toArray().map((c) => String(c.name));
    expect(cols).toEqual(expect.arrayContaining(["topic", "superseded_at"]));
    // the pre-existing row survives and is readable
    db.exec(`INSERT INTO memories (scope, agent_id, content, content_hash, created_at, updated_at) VALUES ('s','a','old','h','2026-01-01','2026-01-01')`);
    expect(listMemoriesSql(sql, { scope: "s", includeSuperseded: true })).toHaveLength(1);
  });
});

describe("turn buffer (mirror → idle extraction)", () => {
  it("inserts turns content-addressed (idempotent re-mirror)", () => {
    const sql = sqliteLike();
    const a = insertTurnSql(sql, { contentHash: "t1", scope: "alice", agentId: "agent-1", role: "user", content: "hi", createdAt: now("01") });
    const b = insertTurnSql(sql, { contentHash: "t1", scope: "alice", agentId: "agent-1", role: "user", content: "hi", createdAt: now("02") });
    expect(a.inserted).toBe(true);
    expect(b.inserted).toBe(false);
    expect(b.id).toBe(a.id);
    expect(countTurnsSql(sql)).toBe(1);
  });

  it("returns un-mined turns oldest-first and deletes processed ones", () => {
    const sql = sqliteLike();
    for (let i = 1; i <= 3; i++) {
      insertTurnSql(sql, { contentHash: `t${i}`, scope: "alice", agentId: "agent-1", role: "user", content: `m${i}`, createdAt: now(String(i)) });
    }
    const pending = pendingTurnsSql(sql, { limit: 10 });
    expect(pending.map((t) => (t as { content: string }).content)).toEqual(["m1", "m2", "m3"]);
    expect(pending[0].scope).toBe("alice");
    deleteTurnsSql(sql, { ids: pending.map((t) => t.id) });
    expect(countTurnsSql(sql)).toBe(0);
  });

  it("respects the batch limit", () => {
    const sql = sqliteLike();
    for (let i = 1; i <= 5; i++) {
      insertTurnSql(sql, { contentHash: `t${i}`, scope: "s", agentId: "a", role: "user", content: `m${i}`, createdAt: now(String(i)) });
    }
    expect(pendingTurnsSql(sql, { limit: 2 })).toHaveLength(2);
  });
});

describe("topic supersession (Agent Memory-mirrored)", () => {
  it("a newer same-topic fact supersedes the older one; latest surfaces, history kept", () => {
    const sql = sqliteLike();
    insertMemorySql(sql, { agentId: "a", scope: "alice", content: "Alice prefers tea.", contentHash: "h1", kind: "fact", topic: "drink preference", createdAt: now("01") });
    insertMemorySql(sql, { agentId: "a", scope: "alice", content: "Alice now prefers oat-milk coffee.", contentHash: "h2", kind: "fact", topic: "drink preference", createdAt: now("02") });
    // active recall shows only the latest
    const active = listMemoriesSql(sql, { scope: "alice" });
    expect(active.map((r) => r.content)).toEqual(["Alice now prefers oat-milk coffee."]);
    // history is preserved when including superseded
    const all = listMemoriesSql(sql, { scope: "alice", includeSuperseded: true });
    expect(all).toHaveLength(2);
    expect(all.map((r) => r.supersededAt)).toEqual([null, expect.stringMatching(/^2026/)]);
  });

  it("keyword recall excludes superseded rows", () => {
    const sql = sqliteLike();
    insertMemorySql(sql, { agentId: "a", scope: "s", content: "Alice prefers tea.", contentHash: "h1", kind: "fact", topic: "drink", createdAt: now("01") });
    insertMemorySql(sql, { agentId: "a", scope: "s", content: "Alice prefers coffee.", contentHash: "h2", kind: "fact", topic: "drink", createdAt: now("02") });
    expect(keywordRecallSql(sql, { scope: "s", terms: ["alice"], limit: 5 }).map((r) => r.content)).toEqual(["Alice prefers coffee."]);
  });

  it("hydrateByIds excludes superseded rows (orphaned vector matches drop out)", () => {
    const sql = sqliteLike();
    const a = insertMemorySql(sql, { agentId: "a", scope: "s", content: "v1", contentHash: "h1", kind: "fact", topic: "t", createdAt: now("01") });
    insertMemorySql(sql, { agentId: "a", scope: "s", content: "v2", contentHash: "h2", kind: "fact", topic: "t", createdAt: now("02") });
    expect(hydrateByIdsSql(sql, [a.id])).toHaveLength(0);
  });

  it("only facts/instructions supersede; events/tasks and different topics are untouched", () => {
    const sql = sqliteLike();
    insertMemorySql(sql, { agentId: "a", scope: "s", content: "deployed v1", contentHash: "h1", kind: "event", topic: "deploys", createdAt: now("01") });
    insertMemorySql(sql, { agentId: "a", scope: "s", content: "deployed v2", contentHash: "h2", kind: "event", topic: "deploys", createdAt: now("02") });
    insertMemorySql(sql, { agentId: "a", scope: "s", content: "drinks tea", contentHash: "h3", kind: "fact", topic: "drink", createdAt: now("03") });
    // both events live on; the fact row exists on a different topic
    expect(keywordRecallSql(sql, { scope: "s", terms: ["deployed"], limit: 5 })).toHaveLength(2);
    expect(keywordRecallSql(sql, { scope: "s", terms: ["drinks"], limit: 5 })).toHaveLength(1);
  });

  it("a content-hash dedupe hit does not supersede anything", () => {
    const sql = sqliteLike();
    insertMemorySql(sql, { agentId: "a", scope: "s", content: "same", contentHash: "h1", kind: "fact", topic: "t", createdAt: now("01") });
    insertMemorySql(sql, { agentId: "a", scope: "s", content: "same", contentHash: "h1", kind: "fact", topic: "t", createdAt: now("02") });
    expect(listMemoriesSql(sql, { scope: "s", includeSuperseded: true })).toHaveLength(1);
  });
});

describe("extraction prompt + parser", () => {
  it("builds a system+user chat prompt with role-labeled transcript", () => {
    const msgs = buildExtractionPrompt("alice", [
      { role: "user", content: "I prefer tea", createdAt: "2026-08-31T00:00:01.000Z" },
      { role: "assistant", content: "noted" },
    ]);
    expect(msgs).toHaveLength(2);
    expect(msgs[0].role).toBe("system");
    expect(msgs[0].content).toContain("fact");
    expect(msgs[0].content).toContain("instruction");
    expect(msgs[0].content).toContain("JSON array");
    expect(msgs[1].content).toContain(`[2026-08-31T00:00:01.000Z] USER: I prefer tea`);
    expect(msgs[1].content).toContain(`Memory scope: alice`);
  });

  it("parses a clean JSON array into typed candidates", () => {
    const items = parseExtraction(`[{"type":"fact","content":"Alice prefers tea.","topic":"drink preference"},{"type":"event","content":"Deployed v2.","topic":"deploys"}]`);
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({ type: "fact", content: "Alice prefers tea.", topic: "drink preference" });
    expect(items[1]).toEqual({ type: "event", content: "Deployed v2." });
  });

  it("tolerates markdown fences and prose around the JSON", () => {
    const text = 'Sure! Here you go:\n```json\n[{"type":"fact","content":"Likes coffee."}]\n```';
    expect(parseExtraction(text)).toEqual([{ type: "fact", content: "Likes coffee." }]);
  });

  it("returns [] for garbage, non-arrays, and empty output", () => {
    expect(parseExtraction("no json here")).toEqual([]);
    expect(parseExtraction('{"type":"fact"}')).toEqual([]);
    expect(parseExtraction("[]")).toEqual([]);
  });

  it("validates kinds, skips empty content, and dedupes within the batch", () => {
    const items = parseExtraction(
      `[{"type":"mystery","content":"anything","topic":"x"},{"type":"","content":""},{"type":"fact","content":"same"},{"type":"fact","content":"same"}]`,
    );
    expect(items).toEqual([{ type: "fact", content: "anything", topic: "x" }, { type: "fact", content: "same" }]);
  });

  it("caps at MEMORY_EXTRACT_MAX_ITEMS", () => {
    const huge = Array.from({ length: MEMORY_EXTRACT_MAX_ITEMS + 5 }, (_, i) => ({ type: "fact", content: `m${i}` }));
    expect(parseExtraction(JSON.stringify(huge))).toHaveLength(MEMORY_EXTRACT_MAX_ITEMS);
  });
});

describe("extraction helpers (llm text + transcript trim)", () => {
  it("normalizes Workers AI chat output shapes", () => {
    expect(llmResponseText({ response: "ok" })).toBe("ok");
    expect(llmResponseText({ result: { response: "nested" } })).toBe("nested");
    expect(llmResponseText({ what: 1 })).toBe("");
    expect(llmResponseText(null)).toBe("");
  });

  it("keeps the whole transcript within budget as-is", () => {
    const turns = Array.from({ length: 3 }, (_, i) => ({ role: "user", content: "x".repeat(10) }));
    expect(trimTranscript(turns, 1000)).toBe(turns);
  });

  it("trims oldest first below the budget while keeping the latest message", () => {
    const long = "z".repeat(400);
    const turns = [
      { role: "user", content: long },
      { role: "assistant", content: "short" },
    ];
    const out = trimTranscript(turns, 250);
    expect(out).toHaveLength(1);
    expect(out[0].content).toBe("short");
    // default budget is exported
    expect(MEMORY_EXTRACT_CHAR_BUDGET).toBeGreaterThan(0);
  });
});