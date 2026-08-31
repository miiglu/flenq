/**
 * Per-installed-agent durable semantic memory (architecture §7.10, spec §3.8).
 * One instance per installed agent (addressed `idFromName(agentId)`) holding its
 * own SQLite database — the source of truth for durable `memories` rows scoped
 * by resolved memory scope. Vectorize is the semantic retrieval index, kept in
 * sync best-effort; keyword `LIKE` over SQLite is the offline/fallback retriever.
 *
 * Storage logic lives in `adapters/memory-core.ts` (pure, testable) and is
 * executed against this object's SQLite via the `SqlLike` surface. RPC methods
 * mirror the `MemoryStore` contract (`recall`/`remember`) plus list/remove for
 * management and debugging.
 */
import { DurableObject } from "cloudflare:workers";

import type { Env } from "../env";
import {
  buildRecallAnswer,
  deleteMemorySql,
  embedTexts,
  ensureMemorySchemaSql,
  insertMemorySql,
  keywordRecallSql,
  listAgentMemoriesSql,
  listMemoriesSql,
  recallRowsToHits,
  semanticRecallSql,
  toMemoryListEntry,
  tokenize,
  wrapEmbeddings,
  wrapSemanticIndex,
  type MemoryListEntry,
  type MemoryListReq,
  type MemoryRecallReq,
  type MemoryRecallResult,
  type MemoryRememberReq,
  type MemoryRemoveReq,
  type RecallHit,
  type SqlLike,
} from "../adapters/memory-core";

export class MemoryDO extends DurableObject<Env> {
  private get sql(): SqlLike {
    return this.ctx.storage.sql as unknown as SqlLike;
  }

  /** Store an explicit fact/instruction, deduped by normalized content hash. */
  async remember(req: MemoryRememberReq): Promise<{ id: number; inserted: boolean }> {
    const now = new Date().toISOString();
    const contentHash = await this.hashContent(req.content);
    const res = insertMemorySql(this.sql, {
      agentId: req.agentId,
      scope: req.scope,
      content: req.content,
      kind: req.kind ?? "fact",
      sessionId: req.sessionId ?? null,
      contentHash,
      createdAt: now,
      updatedAt: now,
    });
    if (res.inserted) {
      await this.indexVectors(req.agentId, req.scope, [{ id: res.id, content: req.content }]);
    }
    return res;
  }

  /**
   * Semantic recall scoped by agentId + memory scope. Vector path (embed query →
   * Vectorize top-K → hydrate from SQLite) with a keyword `LIKE` / recent-memories
   * fallback. Returns `answer` (bullets), `count`, and the hits for debugging.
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
      ? listMemoriesSql(this.sql, { scope: req.scope, limit: req.limit, offset: req.offset })
      : listAgentMemoriesSql(this.sql, { agentId: req.agentId, limit: req.limit, offset: req.offset });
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
        ? listMemoriesSql(this.sql, { scope: req.scope, limit: 100_000 })
        : listAgentMemoriesSql(this.sql, { agentId: req.agentId, limit: 100_000 });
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