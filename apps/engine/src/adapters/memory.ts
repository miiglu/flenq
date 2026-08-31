import type { MemoryStore, MemoryTurn } from "@flenq/engine";
import type { AgentMemoryBinding, AgentMemoryMessage, MemoryDoBinding } from "../env";

/**
 * Memory adapter (architecture §7.10, spec §3.8).
 *
 * Layered:
 *  - **Exact transcript** → `SESSION_STATE` KV (shared by both implementations). The
 *    agent and `memory` block need an ordered `MemoryTurn[]` to rebuild the conversation
 *    and report `count`/`tokenEstimate`; KV is the source of truth for load/append.
 *  - **Durable semantic memory** → `MemoryDO` (SQLite) + Vectorize by default, or the
 *    managed Cloudflare Agent Memory binding (`env.MEMORY`) when bound. Both are
 *    cross-session recall/remember; indexing is best-effort, never breaking a run.
 *
 * `memoryStore(env, scope)` cascades: `MEMORY` (managed Agent Memory) → `AgentMemoryStore`;
 * else `MEMORY_DO` → `DoMemoryStore` (our production default); else KV-only transcript.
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
    protected readonly scope?: string,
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

/**
 * `MemoryStore` backed by our `MemoryDO` + Vectorize (production default). Transcript
 * stays in KV (inherited load/append); `recall`/`remember` route to the per-agent
 * `MemoryDO` via RPC. The DO is addressed `idFromName(agentId)`; the memory `scope`
 * passed in the RPC is the resolved scope portion of the store key (after `mem:`).
 */
export class DoMemoryStore extends AgentMemoryStore {
  /**
   * @param memoryDo  `MEMORY_DO` binding (the per-installed-agent MemoryDO class).
   * @param scope     Tenant/agent id (installed `agentId`) — also the KV transcript
   *                  scope and the MemoryDO instance name.
   */
  constructor(
    kv: KVNamespace,
    private readonly memoryDo?: MemoryDoBinding,
    scope?: string,
  ) {
    super(kv, undefined, scope);
  }

  private instanceId(): string {
    return this.scope ?? "default";
  }

  /** Strip the `mem:` prefix → the resolved memory scope the DO scopes rows by. */
  private scopeOf(key: string): string {
    const scope = key.startsWith("mem:") ? key.slice(4) : key;
    return scope || "default";
  }

  override async recall(key: string, query: string): Promise<string> {
    if (!this.memoryDo) return "";
    try {
      const stub = this.memoryDo.get(this.memoryDo.idFromName(this.instanceId()));
      const res = await stub.recall({
        agentId: this.instanceId(),
        scope: this.scopeOf(key),
        query,
      });
      return res.answer ?? "";
    } catch {
      return "";
    }
  }

  override async remember(key: string, content: string): Promise<void> {
    if (!this.memoryDo) return;
    try {
      const stub = this.memoryDo.get(this.memoryDo.idFromName(this.instanceId()));
      await stub.remember({
        agentId: this.instanceId(),
        scope: this.scopeOf(key),
        content,
      });
    } catch {
      // best-effort
    }
  }

  /** Mirror appended turns into the MemoryDO idle-extraction buffer as well as
   *  the KV transcript (which stays the verbatim source of truth). Tool turns
   *  are dropped by the DO. Best-effort — a DO hiccup never breaks the run. */
  override async append(key: string, turns: MemoryTurn[]): Promise<void> {
    await super.append(key, turns);
    if (!this.memoryDo || !turns.length) return;
    try {
      const stub = this.memoryDo.get(this.memoryDo.idFromName(this.instanceId()));
      await stub.mirrorTurns({
        agentId: this.instanceId(),
        scope: this.scopeOf(key),
        sessionId: key,
        turns,
      });
    } catch {
      // best-effort
    }
  }
}

/** Factory used by `workflow.ts`. Cascade: MEMORY (managed) → MEMORY_DO (ours) → KV-only. */
export function memoryStore(
  env: { SESSION_STATE: KVNamespace; MEMORY?: AgentMemoryBinding; MEMORY_DO?: MemoryDoBinding },
  scope?: string,
): MemoryStore {
  if (env.MEMORY) return new AgentMemoryStore(env.SESSION_STATE, env.MEMORY, scope);
  if (env.MEMORY_DO) return new DoMemoryStore(env.SESSION_STATE, env.MEMORY_DO, scope);
  return new AgentMemoryStore(env.SESSION_STATE, undefined, scope);
}
