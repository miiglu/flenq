import { BLOCK_TYPES } from "@flenq/shared";

export type BindSource = { id: string; label: string; fields: string[] };

/**
 * Curated output field names per block type. Used by the binding picker to
 * suggest sub-fields (e.g. webhook → body, store → rows). Blocks not listed
 * still expose their entire output via `{{ step.<id> }}`.
 */
const OUTPUT_FIELDS: Record<string, string[]> = {
  trigger_http_webhook: ["body", "headers", "query", "method", "path"],
  trigger_scheduler: ["timestamp", "payload"],
  data_store: ["rows", "id", "affected", "operation"],
  http_request: ["status", "body", "headers"],
  ai: ["text", "usage"],
  agent: ["text", "usage"],
  chat_input: ["body", "sessionId", "sender"],
  chat_output: ["reply"],
  condition: ["matched", "item"],
  browser: ["data", "screenshot"],
  media: ["key", "url"],
  memory: ["history", "count"],
  web_search: ["results", "query"],
  switch: ["value", "matchedCase"],
};

type EdgeLike = { source: string; target: string };
type NodeLike = { id: string; type?: string };

/** All nodes that feed (transitively) into `currentId`, in flow order. */
export function computeBindSources(nodes: NodeLike[], edges: EdgeLike[], currentId: string): BindSource[] {
  const adj: Record<string, string[]> = {};
  for (const e of edges) (adj[e.target] ??= []).push(e.source);

  const seen = new Set<string>();
  const stack = [...(adj[currentId] ?? [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const p of adj[id] ?? []) stack.push(p);
  }

  return [...seen].map((id) => {
    const node = nodes.find((n) => n.id === id);
    const type = node?.type ?? "unknown";
    const def = BLOCK_TYPES[type];
    return {
      id,
      label: def?.displayName ?? type,
      fields: OUTPUT_FIELDS[type] ?? [],
    };
  });
}
