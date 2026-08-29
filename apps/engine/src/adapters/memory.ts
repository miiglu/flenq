import type { MemoryStore, MemoryTurn } from "@flenq/engine";
import type { AgentMemoryBinding, AgentMemoryMessage } from "../env";

/**
 * Memory adapter (architecture §7.10, spec §3.8).
 *
 * Two layers:
 *  - **Exact transcript** → `SESSION_STATE` KV. The agent and `memory` block need an
 *    ordered `MemoryTurn[]` to rebuild the conversation and report `count` / `tokenEstimate`,
 *    which Agent Memory (semantic-only) does not store. KV is the source of truth for load/append.
 *  - **Durable semantic memory** → Cloudflare Agent Memory (`env.MEMORY`). On every `append` we
 *    `ingest` the turns so facts/events/instructions are extracted and become recallable across
 *    sessions. Indexing is best-effort: a missing/errored binding never breaks a run.
 *
 * Agent Memory is in private beta and is optional; without it this store still works as a
 * durable (KV-backed) transcript store.
 */
export class AgentMemoryStore implements MemoryStore {
  /**
   * @param scope  Tenant/agent id (we use the installed `agentId`). Prepended to both the KV
   *               transcript key and the Agent Memory profile name so two different agents (and
   *               therefore different Flenq customers) never share a profile or transcript.
   */
  constructor(
    private readonly kv: KVNamespace,
    private readonly binding?: AgentMemoryBinding,
    private readonly scope?: string,
    private readonly kvPrefix = "memstore:",
  ) {}

  private kvKey(key: string): string {
    return `${this.kvPrefix}${this.scope ? `${this.scope}__` : ""}${key}`;
  }

  async load(key: string): Promise<MemoryTurn[]> {
    const raw = await this.kv.get(this.kvKey(key), "json");
    return (raw as MemoryTurn[] | null) ?? [];
  }

  async append(key: string, turns: MemoryTurn[]): Promise<void> {
    const prev = await this.load(key);
    const next = [...prev, ...turns];
    await this.kv.put(this.kvKey(key), JSON.stringify(next));

    if (!this.binding) return;
    try {
      const profile = await this.binding.getProfile(this.profileName(key));
      const messages: AgentMemoryMessage[] = turns
        .filter((t) => t.role !== "tool")
        .map((t) => ({ role: t.role === "assistant" ? "assistant" : "user", content: t.content }));
      if (messages.length) {
        await profile.ingest(messages, { sessionId: key.slice(0, 64) });
      }
    } catch {
      // Semantic indexing is best-effort; never break the run.
    }
  }

  /** Profile names are max 100 chars and limited to [a-zA-Z0-9_-]. */
  private profileName(key: string): string {
    const base = this.scope ? `${this.scope}__${key}` : key;
    const name = base.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 100);
    return name || "default";
  }

  async recall(key: string, query: string): Promise<string> {
    if (!this.binding) return "";
    try {
      const profile = await this.binding.getProfile(this.profileName(key));
      const result = await profile.recall(query, { thinkingLevel: "low", responseLength: "medium" });
      return result.answer ?? "";
    } catch {
      return "";
    }
  }

  async remember(key: string, content: string): Promise<void> {
    if (!this.binding) return;
    try {
      const profile = await this.binding.getProfile(this.profileName(key));
      await profile.remember({ content, sessionId: key.slice(0, 64) });
    } catch {
      // best-effort
    }
  }
}

/** Factory used by `workflow.ts`. */
export function memoryStore(
  env: { SESSION_STATE: KVNamespace; MEMORY?: AgentMemoryBinding },
  scope?: string,
): MemoryStore {
  return new AgentMemoryStore(env.SESSION_STATE, env.MEMORY, scope);
}
