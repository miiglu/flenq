/**
 * Per-installed-agent durable semantic memory (architecture §7.10, spec §3.8).
 * One instance per installed agent (addressed `idFromName(agentId)`) holding its
 * own SQLite database — the source of truth for durable `memories` rows scoped
 * by resolved memory scope. Vectorize is the semantic retrieval index, kept in
 * sync best-effort; keyword `LIKE` over SQLite is the offline/fallback retriever.
 *
 * Automatic extraction (Agent Memory-mirrored): `mirrorTurns` buffers mirrored
 * conversation turns (content-addressed, idempotent); each mirror re-arms the
 * sole idle alarm; on idle the DO batches the un-mined turns, extracts durable
 * memories with Workers AI (fact/event/instruction/task), and stores them via
 * the same content-addressed `remember` path (topic-key supersession included).
 * Turn rows are deleted only after a successful run — failures are kept and
 * re-attempted on a retry cadence. Nothing is lost if extraction is down: the
 * verbatim transcript always lives in KV.
 *
 * Storage logic lives in `adapters/memory-core.ts` (pure, testable) and is
 * executed against this object's SQLite via the `SqlLike` surface.
 */
import { DurableObject } from "cloudflare:workers";

import type { Env } from "../env";
import {
  MEMORY_EXTRACT_CHAR_BUDGET,
  MEMORY_EXTRACT_IDLE_MS,
  MEMORY_EXTRACT_RETRY_MS,
  MEMORY_EXTRACT_MODEL,
  MEMORY_TURN_BATCH,
  buildExtractionPrompt,
  buildRecallAnswer,
  countTurnsSql,
  deleteMemorySql,
  deleteTurnsSql,
  embedTexts,
  ensureMemorySchemaSql,
  insertMemorySql,
  insertTurnSql,
  keywordRecallSql,
  listAgentMemoriesSql,
  listMemoriesSql,
  llmResponseText,
  parseExtraction,
  pendingTurnsSql,
  recallRowsToHits,
  semanticRecallSql,
  toMemoryListEntry,
  tokenize,
  trimTranscript,
  wrapEmbeddings,
  wrapSemanticIndex,
  type ExtractionMessage,
  type MemoryListEntry,
  type MemoryListReq,
  type MemoryMirrorReq,
  type MemoryMirrorResult,
  type MemoryRecallReq,
  type MemoryRecallResult,
  type MemoryRememberReq,
  type MemoryRemoveReq,
  type MemoryTurnRow,
  type RecallHit,
  type SqlLike,
} from "../adapters/memory-core";

type AiChatRun = (model: string, inputs: { messages: ExtractionMessage[] }) => Promise<unknown>;

export class MemoryDO extends DurableObject<Env> {
  private get sql(): SqlLike {
    return this.ctx.storage.sql as unknown as SqlLike;
  }

  /** Store an explicit fact/instruction, deduped by normalized content hash.
   *  Facts/instructions with a `topic` supersede older active same-topic rows. */
  async remember(req: MemoryRememberReq): Promise<{ id: number; inserted: boolean }> {
    return this.persistMemory(req.agentId, req.scope, req.content, req.kind ?? "fact", req.sessionId ?? null, req.topic ?? null);
  }

  /**
   * Mirror a batch of conversation turns into the idle-extraction buffer.
   * Tool turns and empty content are dropped; turns are content-addressed
   * (idempotent — re-mirroring the same turn is a no-op). Each new batch
   * re-arms the idle alarm; a no-AI environment buffers nothing.
   */
  async mirrorTurns(req: MemoryMirrorReq): Promise<MemoryMirrorResult> {
    ensureMemorySchemaSql(this.sql);
    if (!this.env.AI) return { queued: 0, totalBuffered: countTurnsSql(this.sql) };
    const createdAt = new Date().toISOString();
    let queued = 0;
    for (const t of req.turns) {
      const role = String(t.role);
      if (role === "tool") continue;
      const content = String(t.content ?? "").trim();
      if (!content) continue;
      const contentHash = await this.hashContent(`${req.scope}|${req.sessionId ?? ""}|${role}|${content}`);
      const res = insertTurnSql(this.sql, {
        contentHash,
        scope: req.scope,
        agentId: req.agentId,
        sessionId: req.sessionId ?? null,
        role: role === "assistant" ? "assistant" : "user",
        content,
        createdAt,
      });
      if (res.inserted) queued++;
    }
    if (queued > 0) await this.ctx.storage.setAlarm(Date.now() + MEMORY_EXTRACT_IDLE_MS);
    return { queued, totalBuffered: countTurnsSql(this.sql) };
  }

  /** Idle-time extraction: batch un-mined turns → LLM → classified memories.
   *  Single-flight via the `mining` storage flag (the DO alarm is a single slot,
   *  but mirrorTurns may fire while a run is in progress). */
  async alarm(): Promise<void> {
    if (await this.ctx.storage.get("mining")) return;
    await this.ctx.storage.put("mining", true);
    try {
      ensureMemorySchemaSql(this.sql);
      const pending = pendingTurnsSql(this.sql, { limit: MEMORY_TURN_BATCH });
      if (!pending.length) return;
      const byScope = new Map<string, MemoryTurnRow[]>();
      for (const turn of pending) {
        const list = byScope.get(turn.scope) ?? [];
        list.push(turn);
        byScope.set(turn.scope, list);
      }
      for (const [scope, turns] of byScope) {
        await this.extractScope(scope, turns);
      }
    } finally {
      await this.ctx.storage.delete("mining");
    }
  }

  private async extractScope(scope: string, turns: MemoryTurnRow[]): Promise<void> {
    if (!this.env.AI) {
      deleteTurnsSql(this.sql, { ids: turns.map((t) => t.id) });
      return;
    }
    try {
      const transcript = trimTranscript(turns, MEMORY_EXTRACT_CHAR_BUDGET);
      const run = this.env.AI.run as AiChatRun;
      const out = await run(MEMORY_EXTRACT_MODEL, { messages: buildExtractionPrompt(scope, transcript) });
      const items = parseExtraction(llmResponseText(out));
      const agentId = turns[0]?.agentId ?? "default";
      for (const item of items) {
        await this.persistMemory(agentId, scope, item.content, item.type, null, item.topic ?? null);
      }
      // Mined on success — even an empty extraction counts as "processed" (the
      // conversation yielded nothing durable). Only failures are retried.
      deleteTurnsSql(this.sql, { ids: turns.map((t) => t.id) });
    } catch (err) {
      console.error(`[MemoryDO] idle extraction failed for scope "${scope}": ${String(err)}`);
      await this.ctx.storage.setAlarm(Date.now() + MEMORY_EXTRACT_RETRY_MS);
    }
  }

  /** Shared write path: content-address → insert (dedupe + supersede) → embed + index. */
  private async persistMemory(
    agentId: string,
    scope: string,
    content: string,
    kind: string,
    sessionId: string | null,
    topic: string | null,
  ): Promise<{ id: number; inserted: boolean }> {
    const now = new Date().toISOString();
    const contentHash = await this.hashContent(content);
    const res = insertMemorySql(this.sql, {
      agentId,
      scope,
      content,
      kind,
      sessionId,
      contentHash,
      topic,
      createdAt: now,
      updatedAt: now,
    });
    if (res.inserted) {
      await this.indexVectors(agentId, scope, [{ id: res.id, content }]);
    }
    return res;
  }

  /**
   * Semantic recall scoped by agentId + memory scope. Vector path (embed query →
   * Vectorize top-K → hydrate from SQLite) with a keyword `LIKE` / recent-memories
   * fallback. Superseded rows are excluded (they recall as "latest wins"). Returns
   * `answer` (bullets), `count`, and the hits for debugging.
   */
  async recall(req: MemoryRecallReq): Promise<MemoryRecallResult> {
    ensureMemorySchemaSql(this.sql);
    const topK = Math.max(1, Math.min(20, req.limit ?? 5));
    let hits: RecallHit[] = [];

    if (this.env.AI && this.env.VECTORIZE && req.query.trim()) {
      const rows = await semanticRecallSql(
        this.sql,
        { agentId: req.agentId, scope: req.scope, query: req.query, topK },
        { embed: wrapEmbeddings(this.env.AI), index: wrapSemanticIndex(this.env.VECTORIZE) },
      );
      hits = recallRowsToHits(rows);
    }

    if (!hits.length) {
      const terms = tokenize(req.query);
      const rows = terms.length
        ? keywordRecallSql(this.sql, { scope: req.scope, terms, limit: topK })
        : listMemoriesSql(this.sql, { scope: req.scope, limit: topK });
      hits = recallRowsToHits(rows);
    }

    return { answer: buildRecallAnswer(hits), count: hits.length, hits };
  }

  async list(req: MemoryListReq): Promise<{ rows: MemoryListEntry[] }> {
    ensureMemorySchemaSql(this.sql);
    const rows = req.scope
      ? listMemoriesSql(this.sql, { scope: req.scope, limit: req.limit, offset: req.offset, includeSuperseded: true })
      : listAgentMemoriesSql(this.sql, { agentId: req.agentId, limit: req.limit, offset: req.offset, includeSuperseded: true });
    return { rows: rows.map(toMemoryListEntry) };
  }

  /** Remove one memory (by id) or everything in the agent/scope. */
  async remove(req: MemoryRemoveReq): Promise<{ removed: number }> {
    ensureMemorySchemaSql(this.sql);
    let ids: number[];
    if (req.id != null) {
      ids = [req.id];
    } else {
      const rows = req.scope
        ? listMemoriesSql(this.sql, { scope: req.scope, limit: 100_000, includeSuperseded: true })
        : listAgentMemoriesSql(this.sql, { agentId: req.agentId, limit: 100_000, includeSuperseded: true });
      ids = rows.map((r) => r.id);
    }
    if (!ids.length) return { removed: 0 };
    deleteMemorySql(this.sql, { ids });
    if (this.env.VECTORIZE) {
      try {
        await this.env.VECTORIZE.deleteByIds(ids.map((n) => String(n)));
      } catch {
        // best-effort — SQLite rows are the source of truth
      }
    }
    return { removed: ids.length };
  }

  private async hashContent(content: string): Promise<string> {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content.trim()));
    return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  /** Embed + upsert new rows into Vectorize (best-effort; SQLite stays truth). */
  private async indexVectors(
    agentId: string,
    scope: string,
    rows: Array<{ id: number; content: string }>,
  ): Promise<void> {
    if (!this.env.VECTORIZE || !this.env.AI) return;
    try {
      const vectors = await embedTexts(this.env.AI, rows.map((r) => r.content));
      await this.env.VECTORIZE.upsert(
        rows.map((r, i) => ({
          id: String(r.id),
          values: vectors[i] ?? [],
          metadata: { agentId, scope },
        })),
      );
    } catch {
      // semantic indexing is best-effort — never break a run
    }
  }
}