/**
 * Memory store for agent conversation history. Kept behind an interface so the
 * engine runs in unit tests (in-memory) and in Workers (KV-backed) alike.
 */
export interface MemoryTurn {
  role: "user" | "assistant" | "tool";
  content: string;
}

export interface MemoryStore {
  load(key: string): Promise<MemoryTurn[]>;
  append(key: string, turns: MemoryTurn[]): Promise<void>;
  /**
   * Optional durable semantic recall (Cloudflare Agent Memory). Returns a
   * synthesized answer grounded in stored memories, or "" when unavailable.
   * Scoped to the same `key` as `load`/`append`.
   */
  recall?(key: string, query: string): Promise<string>;
  /** Optional explicit fact storage (Cloudflare Agent Memory `remember`). */
  remember?(key: string, content: string): Promise<void>;
}

/** Default in-memory store (tests, or single-process runs). */
export class InMemoryStore implements MemoryStore {
  private data = new Map<string, MemoryTurn[]>();

  async load(key: string): Promise<MemoryTurn[]> {
    return this.data.get(key) ?? [];
  }

  async append(key: string, turns: MemoryTurn[]): Promise<void> {
    const prev = this.data.get(key) ?? [];
    this.data.set(key, [...prev, ...turns]);
  }
}

/**
 * Maps a memory scope selector to a concrete store key. Human-friendly selectors
 * (no binding syntax in the UI):
 *  - `"off"`    → no persistence (returns "")
 *  - `"session"` → this conversation/instance (`globals.sessionId` || `instanceId`)
 *  - `"agent"`   → all the owner's conversations (`globals.agentId`)
 *  - `""` / unset → same as `"session"`
 *  - any other string → used verbatim (advanced custom scope)
 * The engine prefixes the result with `mem:`; an empty scope means no memory.
 */
export function resolveMemoryScope(
  key: string | undefined,
  globals?: Record<string, unknown>,
): string {
  if (key === "off") return "";
  if (key === "agent") {
    return (typeof globals?.agentId === "string" && globals.agentId) || "default";
  }
  if (!key || key === "session") {
    return (
      (typeof globals?.sessionId === "string" && globals.sessionId) ||
      (typeof globals?.instanceId === "string" && globals.instanceId) ||
      "default"
    );
  }
  return key;
}
