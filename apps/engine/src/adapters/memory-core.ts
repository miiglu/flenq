/**
 * Memory storage + recall logic for the `MemoryDO` Durable Object, factored into
 * pure functions over a minimal `SqlLike` surface (same pattern as the platform
 * data store) so the exact code runs on DO SQLite and is unit-testable without a
 * Worker.
 *
 * Model (architecture §7.10, spec §3.8): a `memory` is a durable fact/instruction
 * row scoped by resolved memory scope + agent id. SQLite is the source of truth;
 * Vectorize (via the DO) is the semantic retrieval index; keyword `LIKE` is the
 * offline/fallback retriever. Extraction mirrors Cloudflare Agent Memory (now GA):
 * turns are mirrored into the DO, and on idle the DO batches them → LLM extraction
 * → classification (fact/event/instruction/task) → content-addressed dedupe →
 * storage, with topic-key supersession for facts/instructions. Structure:
 *
 *   DO (per agentId) ── SQLite `memories` rows ──┐
 *   └─ embed + upsert → Vectorize (metadata: agentId+scope)
 *        └─ recall: embed query → vector top-K → hydrate from SQLite → bullets
 *                                   │ (absent/errored) → keyword LIKE fallback
 *   DO turn buffer ── SQLite `turns` rows ── idle alarm → LLM extraction → `memories`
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

/** LLM used for the automatic extraction (mirrors Agent Memory's pipeline). */
export const MEMORY_EXTRACT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
/** Idle window after the last mirrored turn before extraction. */
export const MEMORY_EXTRACT_IDLE_MS = 20_000;
/** Retry cadence after a failed extraction (turns are kept until success). */
export const MEMORY_EXTRACT_RETRY_MS = 5 * 60_000;
/** Max turns per extraction batch. */
export const MEMORY_TURN_BATCH = 200;
/** Transcript character budget fed to the extractor (oldest trimmed first). */
export const MEMORY_EXTRACT_CHAR_BUDGET = 12_000;
/** Max memories returned by one extraction pass. */
export const MEMORY_EXTRACT_MAX_ITEMS = 30;

/** Memory kinds produced by extraction (Cloudflare Agent Memory classification). */
export const MEMORY_KINDS = ["fact", "event", "instruction", "task"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

/** RPC DTOs crossing the `MEMORY_DO` Durable Object boundary (shared everywhere). */
export interface MemoryRememberReq {
  agentId: string;
  scope: string;
  content: string;
  kind?: string;
  sessionId?: string | null;
  /** Canonical topic key — triggers supersession of older same-topic facts/instructions. */
  topic?: string | null;
}
export interface MemoryMirrorReq {
  agentId: string;
  scope: string;
  sessionId?: string;
  /** Raw conversation turns (tool turns are dropped by the DO). */
  turns: Array<{ role: string; content: string }>;
}
export interface MemoryMirrorResult {
  /** Turns buffered for idle extraction (deduped vs already-buffered turns). */
  queued: number;
  /** Turns currently waiting extraction. */
  totalBuffered: number;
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
  topic: string | null;
  supersededAt: string | null;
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
  topic: string | null;
  supersededAt: string | null;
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
  topic TEXT,
  superseded_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS memories_scope_idx ON memories(scope, created_at);
CREATE TABLE IF NOT EXISTS turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  session_id TEXT,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS turns_queue_idx ON turns(scope, id);
`;

export const MEMORY_COLUMNS =
  "id, scope, agent_id, content, kind, session_id, topic, superseded_at, created_at, updated_at";

export function ensureMemorySchemaSql(sql: SqlLike): void {
  sql.exec(MEMORY_SCHEMA_SQL);
  // Idempotent v2 upgrade for databases created before `topic`/`superseded_at`.
  const cols = sql
    .exec("SELECT name FROM pragma_table_info('memories')")
    .toArray()
    .map((c) => String(c.name));
  if (!cols.includes("topic")) sql.exec("ALTER TABLE memories ADD COLUMN topic TEXT");
  if (!cols.includes("superseded_at")) sql.exec("ALTER TABLE memories ADD COLUMN superseded_at TEXT");
}

function rowToMemory(row: Record<string, unknown>): MemoryRow {
  return {
    id: Number(row.id),
    scope: String(row.scope),
    agentId: String(row.agent_id ?? ""),
    content: String(row.content),
    kind: String(row.kind ?? "fact"),
    sessionId: row.session_id == null ? null : String(row.session_id),
    topic: row.topic == null ? null : String(row.topic),
    supersededAt: row.superseded_at == null ? null : String(row.superseded_at),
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
  /** Canonical topic key (facts/instructions) — older same-topic rows are superseded. */
  topic?: string | null;
  /** dedupe key — DO precomputes sha-256 of normalized content */
  contentHash: string;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Insert a memory row, deduped by `contentHash` (a row whose normalized content
 * already exists is returned with `inserted: false` — the id of the existing row).
 * New non-task facts/instructions with a `topic` supersede older active rows on
 * the same scope+topic (Agent Memory's topic-key supersession).
 */
export function insertMemorySql(sql: SqlLike, req: InsertMemoryReq): { id: number; inserted: boolean } {
  ensureMemorySchemaSql(sql);
  const existing = sql.exec("SELECT id FROM memories WHERE content_hash = ?", req.contentHash).toArray();
  if (existing.length) return { id: Number(existing[0].id), inserted: false };
  const now = req.createdAt ?? new Date().toISOString();
  const kind = req.kind ?? "fact";
  sql.exec(
    `INSERT INTO memories (scope, agent_id, content, kind, session_id, content_hash, topic, superseded_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    req.scope,
    req.agentId,
    req.content,
    kind,
    req.sessionId ?? null,
    req.contentHash,
    req.topic ?? null,
    now,
    req.updatedAt ?? now,
  );
  const row = sql.exec("SELECT id FROM memories WHERE content_hash = ?", req.contentHash).toArray();
  const id = row.length ? Number(row[0].id) : 0;
  if (kind !== "task" && req.topic) supersedeMemorySql(sql, { scope: req.scope, topic: req.topic, exceptId: id });
  return { id, inserted: true };
}

/** Mark active fact/instruction rows on the same scope+topic as superseded (Agent
 *  Memory topic-key supersession — latest surfaces, history preserved). */
export function supersedeMemorySql(
  sql: SqlLike,
  req: { scope: string; topic: string; exceptId?: number },
): void {
  const now = new Date().toISOString();
  sql.exec(
    `UPDATE memories SET superseded_at = ?, updated_at = ?
     WHERE scope = ? AND topic = ? AND superseded_at IS NULL
       AND kind IN ('fact', 'instruction') AND id != ?`,
    now,
    now,
    req.scope,
    req.topic,
    req.exceptId ?? -1,
  );
}

/** Active (non-superseded) rows for a scope, newest-first — also the "recent
 *  memories" fallback retriever. Pass `includeSuperseded` for management views. */
export function listMemoriesSql(
  sql: SqlLike,
  req: { scope: string; limit?: number; offset?: number; includeSuperseded?: boolean },
): MemoryRow[] {
  const filter = req.includeSuperseded ? "" : " AND superseded_at IS NULL";
  return sql
    .exec(
      `SELECT ${MEMORY_COLUMNS} FROM memories
       WHERE scope = ?${filter}
       ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      req.scope,
      req.limit ?? 50,
      req.offset ?? 0,
    )
    .toArray()
    .map(rowToMemory);
}

/** Newest-first rows for an agent (management/debug). Active only by default. */
export function listAgentMemoriesSql(
  sql: SqlLike,
  req: { agentId: string; limit?: number; offset?: number; includeSuperseded?: boolean },
): MemoryRow[] {
  const filter = req.includeSuperseded ? "" : " AND superseded_at IS NULL";
  return sql
    .exec(
      `SELECT ${MEMORY_COLUMNS} FROM memories WHERE agent_id = ?${filter}
       ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      req.agentId,
      req.limit ?? 50,
      req.offset ?? 0,
    )
    .toArray()
    .map(rowToMemory);
}

export function countMemoriesSql(sql: SqlLike, req: { scope: string }): number {
  const rows = sql
    .exec("SELECT COUNT(*) AS n FROM memories WHERE scope = ? AND superseded_at IS NULL", req.scope)
    .toArray();
  return Number(rows[0]?.n ?? 0);
}

/** Fetch full rows for the given ids (vector match hydration). Superseded rows are
 *  excluded — a recalled-but-superseded vector match drops out and recall falls
 *  back to keyword/recent (SQLite stays the source of truth). */
export function hydrateByIdsSql(sql: SqlLike, ids: number[]): MemoryRow[] {
  if (!ids.length) return [];
  const placeholders = ids.map(() => "?").join(", ");
  return sql
    .exec(
      `SELECT ${MEMORY_COLUMNS} FROM memories WHERE id IN (${placeholders}) AND superseded_at IS NULL`,
      ...ids,
    )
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
 * bound as `%term%` params and escaped, so no injection risk. Active rows only.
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
      `SELECT ${MEMORY_COLUMNS} FROM memories WHERE scope = ? AND superseded_at IS NULL AND ${clauses}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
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
    topic: r.topic,
    supersededAt: r.supersededAt,
    createdAt: r.createdAt,
  };
}

/* ──────────────────────────────────────────────────────────────────────────── *
 * Automatic extraction — the turn buffer (Agent Memory-mirrored).
 *
 * `append()` mirrors conversation turns into the MemoryDO; a content-addressed
 * hash (scope|session|role|content) makes re-mirroring idempotent. On the DO's
 * idle alarm the un-mined turns are batched (oldest first), trimmed to a
 * character budget, extracted by an LLM, and stored through the same `remember`
 * path. Rows are deleted only after a successful run — a failure keeps them and
 * re-arms on a retry cadence. The verbatim transcript stays in KV regardless.
 * ──────────────────────────────────────────────────────────────────────────── */

export interface MemoryTurnRow {
  id: number;
  scope: string;
  agentId: string;
  sessionId: string | null;
  role: string;
  content: string;
  createdAt: string;
}

export interface InsertTurnReq {
  /** Content-address: sha-256(scope|sessionId|role|content). Idempotent re-mirror. */
  contentHash: string;
  scope: string;
  agentId: string;
  sessionId?: string | null;
  role: "user" | "assistant";
  content: string;
  createdAt?: string;
}

/** Buffer one turn for idle extraction; deduped by content-address. */
export function insertTurnSql(sql: SqlLike, req: InsertTurnReq): { id: number; inserted: boolean } {
  ensureMemorySchemaSql(sql);
  const existing = sql.exec("SELECT id FROM turns WHERE content_hash = ?", req.contentHash).toArray();
  if (existing.length) return { id: Number(existing[0].id), inserted: false };
  sql.exec(
    `INSERT INTO turns (scope, agent_id, session_id, role, content, content_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    req.scope,
    req.agentId,
    req.sessionId ?? null,
    req.role,
    req.content,
    req.contentHash,
    req.createdAt ?? new Date().toISOString(),
  );
  const row = sql.exec("SELECT id FROM turns WHERE content_hash = ?", req.contentHash).toArray();
  return { id: row.length ? Number(row[0].id) : 0, inserted: true };
}

/** Un-mined turns, oldest first (the extraction batch). */
export function pendingTurnsSql(sql: SqlLike, req: { limit?: number }): MemoryTurnRow[] {
  const rows = sql
    .exec(
      `SELECT id, scope, agent_id, session_id, role, content, created_at
       FROM turns ORDER BY id ASC LIMIT ?`,
      req.limit ?? MEMORY_TURN_BATCH,
    )
    .toArray();
  return rows.map((r) => ({
    id: Number(r.id),
    scope: String(r.scope),
    agentId: String(r.agent_id ?? ""),
    sessionId: r.session_id == null ? null : String(r.session_id),
    role: String(r.role),
    content: String(r.content),
    createdAt: String(r.created_at),
  }));
}

export function countTurnsSql(sql: SqlLike): number {
  const rows = sql.exec("SELECT COUNT(*) AS n FROM turns").toArray();
  return Number(rows[0]?.n ?? 0);
}

export function deleteTurnsSql(sql: SqlLike, req: { ids: number[] }): void {
  if (!req.ids.length) return;
  const placeholders = req.ids.map(() => "?").join(", ");
  sql.exec(`DELETE FROM turns WHERE id IN (${placeholders})`, ...req.ids);
}

/** A memory produced by the extractor before classification into the 4 kinds. */
export interface ExtractCandidate {
  type: MemoryKind;
  content: string;
  /** Canonical topic key (facts/instructions) driving supersession. */
  topic?: string;
}

export interface ExtractionMessage {
  role: "system" | "user";
  content: string;
}

/**
 * Structured prompting for idle extraction (mirrors Agent Memory's extractor:
 * role-labeled transcript, absolute timestamps, JSON-only output, candidate
 * classification into fact/event/instruction/task with topic keys).
 */
export function buildExtractionPrompt(
  scope: string,
  turns: Array<{ role: string; content: string; createdAt?: string }>,
): ExtractionMessage[] {
  const transcript = turns
    .map((t) => `${t.createdAt ? `[${t.createdAt}] ` : ""}${t.role.toUpperCase()}: ${t.content.trim()}`)
    .join("\n");
  const system = `You are the memory consolidator for an agent conversation. Read the transcript and extract only durable, reusable memories worth remembering across future conversations. Classify each into exactly one type:
- "fact" — stable knowledge, preference, or identity about a person, project, or organization (e.g. "Alice prefers tea over coffee").
- "event" — a completed, time-anchored occurrence (a deployment, a decision, a milestone).
- "instruction" — a reusable procedure, workflow, or convention the agent must follow.
- "task" — a short-lived, session-scoped open item or follow-up.

Rules:
- Write each memory as ONE concise, standalone sentence that makes sense without the conversation.
- Skip greetings, chit-chat, and one-off small talk. When nothing is durable, return an empty array.
- For a fact or instruction with a stable subject, include a short "topic" key (a noun phrase, e.g. "coffee preference") — used to supersede older versions of the same topic.
- Resolve relative time references ("yesterday", "next week") to absolute dates from the transcript timestamps.
- Respond with ONLY a JSON array of objects: [{"type": "...", "content": "...", "topic": "..."}] — no prose, no markdown fences.`;
  const user = `Memory scope: ${scope || "(default)"}\n\nTranscript:\n${transcript}`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/**
 * Defensively parse the LLM's answer into extraction candidates. Tolerates
 * markdown fences + surrounding prose; validates against the 4 kinds; dedupes
 * within the batch; caps at `MEMORY_EXTRACT_MAX_ITEMS`.
 */
export function parseExtraction(text: string): ExtractCandidate[] {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start === -1 || end <= start) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ExtractCandidate[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as Record<string, unknown>;
    const type = (MEMORY_KINDS as readonly string[]).includes(String(candidate.type))
      ? (candidate.type as MemoryKind)
      : "fact";
    const content = typeof candidate.content === "string" ? candidate.content.trim() : "";
    if (!content) continue;
    const topic = typeof candidate.topic === "string" && candidate.topic.trim()
      ? candidate.topic.trim()
      : undefined;
    const key = `${type}::${content.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type, content, topic: type === "fact" || type === "instruction" ? topic : undefined });
    if (out.length >= MEMORY_EXTRACT_MAX_ITEMS) break;
  }
  return out;
}

/** Normalize the Workers AI chat output into its text payload. */
export function llmResponseText(output: unknown): string {
  if (output == null) return "";
  const o = output as { response?: unknown; result?: unknown };
  if (typeof o.response === "string") return o.response;
  if (o.result && typeof o.result === "object" && "response" in o.result) {
    const nested = (o.result as Record<string, unknown>).response;
    if (typeof nested === "string") return nested;
  }
  return "";
}

/** Keep the tail of a transcript within a character budget (oldest messages are
 *  trimmed first); always retains at least the latest message. */
export function trimTranscript(
  turns: Array<{ role: string; content: string; createdAt?: string }>,
  maxChars = MEMORY_EXTRACT_CHAR_BUDGET,
): Array<{ role: string; content: string; createdAt?: string }> {
  if (!turns.length) return turns;
  const total = turns.reduce((n, t) => n + t.content.length, 0);
  if (total <= maxChars) return turns;
  const out: Array<{ role: string; content: string; createdAt?: string }> = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const add = turns[i].content.length;
    if (out.length && used + add > maxChars) break;
    out.unshift(turns[i]);
    used += add;
  }
  return out;
}