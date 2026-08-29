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
