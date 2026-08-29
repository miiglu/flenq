import type { Executor, ExecutorInput, NodeOutput } from "../types";
import { runExecutor, field } from "./util";
import type { MemoryStore, MemoryTurn } from "../memory";

/** Rough token estimate (≈4 chars/token) for measurability. */
function estimateTokens(turns: MemoryTurn[]): number {
  return Math.ceil(turns.reduce((n, t) => n + t.content.length, 0) / 4);
}

/**
 * Memory node: a shareable, measurable conversation store. Loads history from
 * the backing store (keyed by the node's session key), applies the turn cap,
 * and exposes `history` / `count` / `tokenEstimate` for binding and logging.
 * The agent references this node by id and reads/writes the same key.
 */
export const memoryExecutor = (store: MemoryStore | undefined): Executor => {
  return async (input: ExecutorInput): Promise<NodeOutput> => {
    return runExecutor(input, async (config) => {
      const sessionKey = field<string>(config, "sessionKey", input.nodeId);
      const maxTurns = Math.max(1, field<number>(config, "maxTurns", 20));
      const key = `mem:${sessionKey}`;

      if (!store) {
        return { history: [], count: 0, tokenEstimate: 0, fallback: true };
      }

      const all = await store.load(key);
      const history = all.slice(-maxTurns);
      return {
        history,
        count: history.length,
        tokenEstimate: estimateTokens(history),
        fallback: false,
      };
    });
  };
};
