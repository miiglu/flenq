import type { Executor, ExecutorInput, NodeOutput } from "../types";
import { runExecutor, field } from "./util";
import type { MemoryStore, MemoryTurn } from "../memory";
import { resolveMemoryScope } from "../memory";

/** Rough token estimate (≈4 chars/token) for measurability. */
function estimateTokens(turns: MemoryTurn[]): number {
  return Math.ceil(turns.reduce((n, t) => n + t.content.length, 0) / 4);
}

/**
 * Memory node: a shareable, measurable conversation store. Loads history from
 * the backing store (keyed by `sessionKey`, namespaced `mem:<sessionKey>`),
 * applies the turn cap, and exposes `history` / `count` / `tokenEstimate` for
 * binding and logging.
 *
 * Sharing contract: the agent and this node read/write the SAME transcript only
 * when the agent's `memoryKey` config equals this node's `sessionKey` (both land
 * in the `mem:` namespace via the same `MemoryStore`). Set both to e.g.
 * `{{globals.sessionId}}` to make the agent persist into this node's store. The
 * agent does NOT auto-discover this node — key equality is the contract.
 */
export const memoryExecutor = (store: MemoryStore | undefined): Executor => {
  return async (input: ExecutorInput): Promise<NodeOutput> => {
      return runExecutor(input, async (config) => {
        const scope = resolveMemoryScope(field<string>(config, "sessionKey", "session"), input.globals);
        const maxTurns = Math.max(1, field<number>(config, "maxTurns", 20));
        const query = field<string>(config, "query", "");
        const rememberText = field<string>(config, "remember", "");
        const key = scope ? `mem:${scope}` : "";

      if (!store) {
        throw new Error("Memory store not configured — bind the memory backend before using the memory block");
      }

      if (rememberText && store.remember) {
        try {
          await store.remember(key, rememberText);
        } catch {
          // best-effort
        }
      }

      const all = await store.load(key);
      const history = all.slice(-maxTurns);

      let recall = "";
      if (query && store.recall) {
        try {
          recall = await store.recall(key, query);
        } catch {
          recall = "";
        }
      }

      return {
        history,
        count: history.length,
        tokenEstimate: estimateTokens(history),
        recall,
        fallback: false,
      };
    });
  };
};
