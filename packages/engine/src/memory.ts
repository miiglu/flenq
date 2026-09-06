/**
 * Memory store for agent conversation history. Kept behind an interface so the
 * engine runs in unit tests (in-memory) and in Workers (KV-backed) alike.
 */
import type { MediaRef } from "./executors/ai";

export interface MemoryTurn {
  role: "user" | "assistant" | "tool";
  content: string;
  /**
   * Media refs attached to THIS turn, persisted url-based so later turns can
   * re-attach and re-analyze the same attachments (spec §2.3 image history).
   * Raw base64 bodies are excluded from durable transcripts — only engine refs
   * (`/media/{key}`) or public URLs are stored; vision re-resolves them from
   * storage at runtime.
   */
  media?: MediaRef[];
}

export interface MemoryStore {
  load(key: string): Promise<MemoryTurn[]>;
  append(key: string, turns: MemoryTurn[]): Promise<void>;
  /**
   * Optional durable semantic recall (memory adapter). Returns a
   * synthesized answer grounded in stored memories, or "" when unavailable.
   * Scoped to the same `key` as `load`/`append`.
   */
  recall?(key: string, query: string): Promise<string>;
  /** Optional explicit fact storage (durable memory `remember`). */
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
