/**
 * Memory storage + recall logic for the `MemoryDO` Durable Object, factored into
 * pure functions over a minimal `SqlLike` surface (same pattern as the platform
 * data store) so the exact code runs on DO SQLite and is unit-testable without a
 * Worker.
 *
 * Model (architecture §7.10, spec §3.8): a `memory` is a durable fact/instruction
 * row scoped by resolved memory scope + agent id. SQLite is the source of truth;
 * Vectorize (via the DO) is the semantic retrieval index; keyword `LIKE` is the
 * offline/fallback retriever. Structure:
 *
 *   DO (per agentId) ── SQLite `memories` rows ──┐
 *   └─ embed + upsert → Vectorize (metadata: agentId+scope)
 *        └─ recall: embed query → vector top-K → hydrate from SQLite → bullets
 *                                   │ (absent/errored) → keyword LIKE fallback
 *
 * The embedding/index surfaces are narrow interfaces (`Embeddings`, `SemanticIndex`)
 * so recall can run under unit tests and degrade to keyword/recent when Vectorize
 * (or Workers AI) is not bound.
 */

import type { SqlLike } from "./platform-store";

export type { SqlLike } from "./platform-store";

export const EMBED_MODEL = "@cf/baai/bge-base-en-v1.5";
/** Embedding dimensionality of `EMBED_MODEL` — must match the Vectorize index. */
export const MEMORY_EMBED_DIM = 768;

/** RPC DTOs crossing the `MEMORY_DO` Durable Object boundary (shared everywhere). */
export interface MemoryRememberReq {
  agentId: string;
  scope: string;
  content: string;
  kind?: string;
  sessionId?: string | null;
}
export interface MemoryRecallReq {
  agentId: string;
  scope: string;
  query: string;
  limit?: number;
}
export interface MemoryListReq {
  agentId: string;
  scope?: string;
  limit?: number;
  offset?: number;
}
export interface MemoryRemoveReq {
  agentId: string;
  scope?: string;
  id?: number;
}

export interface MemoryRow {
  id: number;
  scope: string;
  agentId: string;
  content: string;
  kind: string;
  sessionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryListEntry {
  id: number;
  scope: string;
  agentId: string;
  content: string;
  kind: string;
  sessionId: string | null;
  createdAt: string;
}

const MEMORY_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  content TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'fact',
  session_id TEXT,
  content_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS memories_scope_idx ON memories(scope, created_at);
`;

export const MEMORY_COLUMNS =
  "id, scope, agent_id, content, kind, session_id, created_at, updated_at";

export function ensureMemorySchemaSql(sql: SqlLike): void {
  sql.exec(MEMORY_SCHEMA_SQL);
}

function rowToMemory(row: Record<string, unknown>): MemoryRow {
  return {
    id: Number(row.id),
    scope: String(row.scope),
    agentId: String(row.agent_id ?? ""),
    content: String(row.content),
    kind: String(row.kind ?? "fact"),
    sessionId: row.session_id == null ? null : String(row.session_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export interface InsertMemoryReq {
  agentId: string;
  scope: string;
  content: string;
  kind?: string;
  sessionId?: string | null;
  /** dedupe key — DO precomputes sha-256 of normalized content */
  contentHash: string;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Insert a memory row, deduped by `contentHash` (a row whose normalized content
 * already exists is returned with `inserted: false` — the id of the existing row).
 */
export function insertMemorySql(sql: SqlLike, req: InsertMemoryReq): { id: number; inserted: boolean } {
  ensureMemorySchemaSql(sql);
  const existing = sql.exec("SELECT id FROM memories WHERE content_hash = ?", req.contentHash).toArray();
  if (existing.length) return { id: Number(existing[0].id), inserted: false };
  const now = req.createdAt ?? new Date().toISOString();
  sql.exec(
    `INSERT INTO memories (scope, agent_id, content, kind, session_id, content_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    req.scope,
    req.agentId,
    req.content,
    req.kind ?? "fact",
    req.sessionId ?? null,
    req.contentHash,
    now,
    req.updatedAt ?? now,
  );
  const row = sql.exec("SELECT id FROM memories WHERE content_hash = ?", req.contentHash).toArray();
  return { id: row.length ? Number(row[0].id) : 0, inserted: true };
}

/** Newest-first rows for a scope (also the "recent memories" fallback retriever). */
export function listMemoriesSql(
  sql: SqlLike,
  req: { scope: string; limit?: number; offset?: number },
): MemoryRow[] {
  return sql
    .exec(
      `SELECT ${MEMORY_COLUMNS} FROM memories WHERE scope = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      req.scope,
      req.limit ?? 50,
      req.offset ?? 0,
    )
    .toArray()
    .map(rowToMemory);
}

/** Newest-first rows for an agent (no scope filter — for debugging/cleanup). */
export function listAgentMemoriesSql(
  sql: SqlLike,
  req: { agentId: string; limit?: number; offset?: number },
): MemoryRow[] {
  return sql
    .exec(
      `SELECT ${MEMORY_COLUMNS} FROM memories WHERE agent_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      req.agentId,
      req.limit ?? 50,
      req.offset ?? 0,
    )
    .toArray()
    .map(rowToMemory);
}

export function countMemoriesSql(sql: SqlLike, req: { scope: string }): number {
  const rows = sql.exec("SELECT COUNT(*) AS n FROM memories WHERE scope = ?", req.scope).toArray();
  return Number(rows[0]?.n ?? 0);
}

/** Fetch full rows for the given ids (vector match hydration). */
export function hydrateByIdsSql(sql: SqlLike, ids: number[]): MemoryRow[] {
  if (!ids.length) return [];
  const placeholders = ids.map(() => "?").join(", ");
  return sql
    .exec(`SELECT ${MEMORY_COLUMNS} FROM memories WHERE id IN (${placeholders})`, ...ids)
    .toArray()
    .map(rowToMemory);
}

export function deleteMemorySql(sql: SqlLike, req: { ids: number[] }): void {
  if (!req.ids.length) return;
  const placeholders = req.ids.map(() => "?").join(", ");
  sql.exec(`DELETE FROM memories WHERE id IN (${placeholders})`, ...req.ids);
}

/** Escape `LIKE` wildcards so user terms match literally (paired with ESCAPE '\'). */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** Query → search terms: lowercase, alphanumeric split, ≥2 chars, deduped, capped. */
export function tokenize(query: string): string[] {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  return Array.from(new Set(terms)).slice(0, 12);
}

/**
 * AND-based keyword recall over `content` (offline/fallback retriever). Terms are
 * bound as `%term%` params and escaped, so no injection risk.
 */
export function keywordRecallSql(
  sql: SqlLike,
  req: { scope: string; terms: string[]; limit?: number },
): MemoryRow[] {
  if (!req.terms.length) return [];
  const limit = Math.max(1, req.limit ?? 5);
  const clauses = req.terms.map(() => "content LIKE ? ESCAPE '\\'").join(" AND ");
  return sql
    .exec(
      `SELECT ${MEMORY_COLUMNS} FROM memories WHERE scope = ? AND ${clauses} ORDER BY created_at DESC, id DESC LIMIT ?`,
      req.scope,
      ...req.terms.map((t) => `%${escapeLike(t)}%`),
      limit,
    )
    .toArray()
    .map(rowToMemory);
}

/** Narrow Workers AI-like surface for embeddings (testable). */
export type AiEmbedLike = {
  run(model: string, inputs: { text: string | string[] }): Promise<unknown>;
};

/**
 * Embed texts via Workers AI. Normalizes both output shapes the runtime has
 * returned across versions: `{ data: [{ embedding: number[] }] }` and
 * `{ data: number[][] }`.
 */
export async function embedTexts(ai: AiEmbedLike, texts: string[]): Promise<number[][]> {
  const out = (await ai.run(EMBED_MODEL, { text: texts })) as {
    data?: Array<number[] | { embedding?: number[] }>;
  };
  const rows = Array.isArray(out.data) ? out.data : [];
  return rows.map((row) => (Array.isArray(row) ? row : (row.embedding ?? [])));
}

export interface Embeddings {
  embed(texts: string[]): Promise<number[][]>;
}

export function wrapEmbeddings(ai: AiEmbedLike): Embeddings {
  return { embed: (texts) => embedTexts(ai, texts) };
}

export interface SemanticIndexMatch {
  id: string;
  score: number;
}

export interface SemanticIndex {
  query(
    vector: number[],
    opts: { topK: number; filter?: Record<string, string> },
  ): Promise<SemanticIndexMatch[]>;
}

/** Minimal Vectorize-like surface for recall (testable). */
export type VectorizeLike = {
  query(
    vector: number[],
    opts: { topK?: number; filter?: Record<string, string>; returnMetadata?: boolean },
  ): Promise<{ matches: Array<{ id: string; score: number }> }>;
};

export function wrapSemanticIndex(index: VectorizeLike): SemanticIndex {
  return {
    async query(vector, opts) {
      const res = await index.query(vector, {
        topK: opts.topK,
        filter: opts.filter,
        returnMetadata: true,
      });
      return res.matches.map((m) => ({ id: String(m.id), score: m.score }));
    },
  };
}

/**
 * Vector-state recall: embed the query → semantic top-K (tenant-filtered by
 * agentId+scope) → hydrate full content from SQLite, preserved in index rank
 * order. Returns [] when embeddings/index are absent, the query is empty, or
 * anything errors — the caller falls back to keyword/recent recall.
 */
export async function semanticRecallSql(
  sql: SqlLike,
  req: { agentId: string; scope: string; query: string; topK?: number },
  deps: { embed?: Embeddings; index?: SemanticIndex },
): Promise<MemoryRow[]> {
  if (!deps.embed || !deps.index || !req.query.trim()) return [];
  const topK = Math.max(1, req.topK ?? 5);
  try {
    const [queryVec] = await deps.embed.embed([req.query]);
    if (!queryVec || !queryVec.length) return [];
    const matches = await deps.index.query(queryVec, {
      topK,
      filter: { agentId: req.agentId, scope: req.scope },
    });
    const ids = matches
      .map((m) => Number(m.id))
      .filter((n) => Number.isFinite(n) && n > 0)
      .slice(0, topK);
    if (!ids.length) return [];
    return rankRowsById(hydrateByIdsSql(sql, ids), ids);
  } catch {
    return [];
  }
}

/** Re-order hydrated rows to match the index's result ranking. */
export function rankRowsById(rows: MemoryRow[], ids: number[]): MemoryRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is MemoryRow => !!r);
}

export interface RecallHit {
  id: number;
  content: string;
  score: number | null;
}

export interface RecallResult {
  answer: string;
  count: number;
  hits: RecallHit[];
}

export type MemoryRecallResult = RecallResult;

export function recallRowsToHits(rows: MemoryRow[], scores?: Record<number, number>): RecallHit[] {
  return rows.map((r) => ({ id: r.id, content: r.content, score: scores?.[r.id] ?? null }));
}

/** Render hits as a deterministic bullet list injected into the prompt. */
export function buildRecallAnswer(hits: RecallHit[]): string {
  return hits.map((h) => `- ${h.content.trim()}`).join("\n");
}

export function toMemoryListEntry(r: MemoryRow): MemoryListEntry {
  return {
    id: r.id,
    scope: r.scope,
    agentId: r.agentId,
    content: r.content,
    kind: r.kind,
    sessionId: r.sessionId,
    createdAt: r.createdAt,
  };
}