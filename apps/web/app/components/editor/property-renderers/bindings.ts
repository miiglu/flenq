import { BLOCK_TYPES, type FlowGraph, type FlowNode } from "@flenq/shared";

/**
 * A bindable output tree for a single upstream block instance. The engine
 * resolves dotted paths (`{{ step.<id>.a.b }}`) via `deepGet`, so nested
 * objects are just dotted paths here. `object` fields can be drilled into;
 * `array` fields denote an array element (bind `[0]` implicitly).
 */
export type BindNode =
  | { kind: "field"; path: string; label: string }
  | { kind: "array"; path: string; label: string; children?: BindNode[] }
  | { kind: "object"; path: string; label: string; children: BindNode[] };

export type BindSource = { id: string; label: string; tree: BindNode[] };

const obj = (
  path: string,
  label: string,
  children: Array<[string, string]>,
): BindNode => ({
  kind: "object",
  path,
  label,
  children: children.map(([cpath, clabel]) => ({ kind: "field", path: cpath, label: clabel })),
});

const arr = (path: string, label: string, children: BindNode[] = []): BindNode => ({
  kind: "array",
  path,
  label,
  children,
});

const field = (path: string, label: string): BindNode => ({ kind: "field", path, label });

const MEDIA_TREE = arr("media[0]", "media[]", [
  field("media[0].url", "url"),
  field("media[0].kind", "kind"),
  field("media[0].name", "name"),
  field("media[0].contentType", "contentType"),
]);

const MESSAGE_TREE = obj("message", "message", [
  ["message.session_id", "session_id"],
  ["message.sender", "sender"],
  ["message.sender_name", "sender_name"],
  ["message.text", "text"],
  ["message.channel", "channel"],
  ["message.timestamp", "timestamp"],
]);

/**
 * Curated tree for `wait_for_inbound` — the whole inbound event, shaped by the
 * block's `listen` kind + `channel` so Telegram callback/message fields are
 * pickable BEFORE any run. Live outputs still override once the block runs.
 */
function waitListenTree(cfg: Record<string, unknown>): BindNode[] {
  const listen = typeof cfg.listen === "string" ? cfg.listen : "any";
  const channel = typeof cfg.channel === "string" && cfg.channel !== "any" ? cfg.channel : undefined;
  const isTelegram = channel === "telegram" || channel === undefined;

  if (listen === "cron") {
    return [field("type", "type"), field("timestamp", "timestamp"), field("payload", "payload")];
  }
  if (listen === "data_change") {
    return [
      obj("row", "row", [["row.id", "id"], ["row.name", "name"], ["row.value", "value"]]),
      field("kind", "kind"),
      field("table", "table"),
    ];
  }
  if (listen === "webhook") {
    return [field("type", "type"), field("channel", "channel"), field("payload", "payload"), field("timestamp", "timestamp")];
  }

  const tree: BindNode[] = [field("type", "type"), field("channel", "channel"), MESSAGE_TREE, MEDIA_TREE];
  if (isTelegram) {
    const wantsCallback = listen === "callback_query" || listen === "any";
    const wantsPoll = listen === "poll_answer" || listen === "any";
    if (wantsCallback || wantsPoll) {
      const payloadChildren: Array<[string, string]> = [];
      if (wantsCallback) {
        payloadChildren.push(["payload.callbackQueryId", "callbackQueryId"], ["payload.data", "data"]);
      }
      if (wantsPoll) payloadChildren.push(["payload.pollId", "pollId"], ["payload.optionIds", "optionIds"]);
      payloadChildren.push(["payload.userId", "userId"]);
      if (wantsPoll) payloadChildren.push(["payload.voterChatId", "voterChatId"]);
      tree.push(obj("payload", "payload", payloadChildren));
      if (wantsCallback) {
        tree.push(
          obj("payload.messageRef", "messageRef", [
            ["payload.messageRef.chatId", "chatId"],
            ["payload.messageRef.messageId", "messageId"],
          ]),
        );
      }
    } else {
      tree.push(field("payload", "payload"));
    }
    tree.push(field("connectionId", "connectionId"));
  } else {
    tree.push(field("payload", "payload"));
  }
  tree.push(field("timestamp", "timestamp"), field("event_id", "event_id"));
  return tree;
}

/** Curated tree for a block instance, honoring channel/listen config. */
function treeForType(type: string, cfg: Record<string, unknown>): BindNode[] {
  if (type === "wait_for_inbound") return waitListenTree(cfg);
  return OUTPUT_TREES[type] ?? [];
}

/**
 * Curated output trees per block type — the 90% shapes. `path` is the full
 * dotted path the picker inserts (which the engine resolves deep). Unknown
 * types still expose the whole output via `{{ step.<id> }}`.
 */
const OUTPUT_TREES: Record<string, BindNode[]> = {
  trigger_http_webhook: [
    obj("body", "body", [["body.query", "query"], ["body.name", "name"]]),
    field("headers", "headers"),
    field("query", "query"),
    field("method", "method"),
    field("path", "path"),
  ],
  trigger_scheduler: [field("timestamp", "timestamp"), field("payload", "payload")],
  trigger_data_change: [
    obj("row", "row", [["row.id", "id"], ["row.name", "name"], ["row.value", "value"]]),
    field("table", "table"),
    field("kind", "kind"),
  ],
  data_store: [
    arr("rows[0]", "rows[]", [
      field("rows[0].id", "id"),
      field("rows[0].name", "name"),
      field("rows[0].value", "value"),
    ]),
    field("id", "id"),
    field("affected", "affected"),
    field("operation", "operation"),
  ],
  http_request: [
    field("status", "status"),
    field("ok", "ok"),
    obj("headers", "headers", [
      ["headers.content-type", "content-type"],
      ["headers.content-length", "content-length"],
      ["headers.cf-ray", "cf-ray"],
      ["headers.cache-control", "cache-control"],
      ["headers.content-encoding", "content-encoding"],
    ]),
    field("body", "body"),
    obj("body", "body (json)", [["body.id", "id"], ["body.name", "name"], ["body.email", "email"]]),
  ],
  ai: [field("text", "text"), field("usage", "usage")],
  agent: [field("text", "text"), field("usage", "usage")],
  chat_input: [
    field("message", "message"),
    field("channel", "channel"),
    field("sender", "sender"),
    arr("media[0]", "media[]", [
      field("media[0].url", "url"),
      field("media[0].kind", "kind"),
      field("media[0].name", "name"),
      field("media[0].contentType", "contentType"),
    ]),
  ],
  chat_output: [
    // What the channel adapter returned — bind a Telegram Out node's messageId
    // into the next Telegram Out node's Edit message (the edit/delete pattern).
    field("messageId", "messageId"),
    field("delivered", "delivered"),
    field("noop", "noop"),
  ],
  condition: [field("matched", "matched"), field("item", "item")],
  browser: [
    obj("data", "data", [["data.url", "url"], ["data.title", "title"]]),
    field("screenshot", "screenshot"),
  ],
  media: [field("key", "key"), field("url", "url")],
  memory: [field("history", "history"), field("count", "count")],
  web_search: [
    arr("results[0]", "results[]", [
      field("results[0].title", "title"),
      field("results[0].link", "link"),
      field("results[0].snippet", "snippet"),
    ]),
    field("query", "query"),
  ],
  switch: [field("value", "value"), field("matchedCase", "matchedCase")],
};

// Telegram aliases reuse the generic chat trees so bindings stay discoverable
// on the pinned blocking type names. wait_for_inbound is intentionally NOT
// curated here: its output is the whole inbound event ({ matched, ...event }),
// which varies by listen kind — it binds like any dynamic-output block (whole
// output {{ step.<id> }} before a run, full live tree from actual outputs after).
OUTPUT_TREES.telegram_input = OUTPUT_TREES.chat_input;
OUTPUT_TREES.telegram_output = OUTPUT_TREES.chat_output;

type EdgeLike = { source: string; target: string };
type NodeLike = {
  id: string;
  type?: string;
  config?: Record<string, unknown>;
  data?: { config?: Record<string, unknown> };
};

/** Read a node's stored config, tolerating both `config` and React Flow's `data.config`. */
function nodeConfig(node: NodeLike | undefined): Record<string, unknown> {
  return ((node?.config as Record<string, unknown>) ?? (node?.data?.config as Record<string, unknown>) ?? {}) as Record<string, unknown>;
}

/**
 * A saved sub-flow, minimally typed so the Function drill-down can read its
 * graph (the sub-flow body) without coupling to the api/UserFlow type.
 */
export type SubFlowLike = {
  id: string;
  graph?: unknown;
};

/** Prefix every path in a bind tree with `prefix.` (used for sub-flow nodes). */
function prefixTree(nodes: BindNode[], prefix: string): BindNode[] {
  return nodes.map((n) => {
    if (n.kind === "field") {
      return { ...n, path: `${prefix}.${n.path}` };
    }
    if (n.kind === "array") {
      return {
        ...n,
        path: `${prefix}.${n.path}`,
        children: n.children ? prefixTree(n.children, prefix) : undefined,
      };
    }
    return {
      kind: "object",
      path: `${prefix}.${n.path}`,
      label: n.label,
      children: prefixTree(n.children, prefix),
    };
  });
}

/**
 * Build a bind source tree for a Function (`custom`) block from the referenced
 * sub-flow's graph. Each inner node becomes an expandable branch that reuses
 * that node type's curated output tree, with paths prefixed so the inserted
 * binding is `{{ step.<fnId>.<subNodeId>.<field> }}`.
 */
export function buildFunctionTree(graph: unknown): BindNode[] {
  const g = (graph ?? {}) as Partial<FlowGraph>;
  const nodes = Array.isArray(g.nodes) ? (g.nodes as FlowNode[]) : [];
  const out: BindNode[] = [];

  for (const n of nodes) {
    const def = BLOCK_TYPES[n.type];
    const label = n.name?.trim() || def?.displayName || n.type;
    const curated = OUTPUT_TREES[n.type] ?? [];
    const children = curated.length ? prefixTree(curated, n.id) : [];
    out.push({
      kind: children.length ? "object" : "field",
      path: n.id,
      label,
      children,
    });
  }

  return out;
}

function inferNodes(value: unknown, basePath: string, label: string, depth = 0): BindNode | null {
  if (depth > 3) return field(basePath, label);
  if (value === null || value === undefined) return field(basePath, label);
  if (Array.isArray(value)) {
    if (value.length === 0) return arr(`${basePath}[0]`, `${label}[]`);
    const child = inferNodes(value[0], `${basePath}[0]`, "item", depth + 1);
    return arr(`${basePath}[0]`, `${label}[]`, child ? [child] : []);
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).slice(0, 20);
    if (entries.length === 0) return field(basePath, label);
    return obj(basePath, label, entries.map(([k, v]) => {
      const p = `${basePath}.${k}`;
      const n = inferNodes(v, p, k, depth + 1);
      return n ? [p, n.label] as [string, string] : [p, k] as [string, string];
    }));
  }
  return field(basePath, label);
}

function liveTreeFor(nodeId: string, lastOutputs: Record<string, unknown>): BindNode[] | null {
  const out = lastOutputs[nodeId];
  if (out === undefined || out === null) return null;
  if (typeof out !== "object") return [field("value", "value")];
  const entries = Object.entries(out as Record<string, unknown>).slice(0, 30);
  return entries.map(([k, v]) => inferNodes(v, k, k) ?? field(k, k));
}

/** All nodes that feed (transitively) into `currentId`, in flow order. */
export function computeBindSources(
  nodes: NodeLike[],
  edges: EdgeLike[],
  currentId: string,
  subFlows?: SubFlowLike[],
  lastOutputs?: Record<string, unknown>,
): BindSource[] {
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

    // Function blocks expose the sub-flow's internal nodes as the bind shape.
    if (type === "custom") {
      const cfg = nodeConfig(node);
      const subFlowId = cfg.subFlow as string | undefined;
      const inline = cfg.flow as unknown;
      const graph = subFlowId ? subFlows?.find((f) => f.id === subFlowId)?.graph : inline;
      return {
        id,
        label: def?.displayName ?? type,
        tree: graph ? buildFunctionTree(graph) : [],
      };
    }

    const cfg = nodeConfig(node);
    const curated = treeForType(type, cfg);
    const declared = cfg.declaredOutputs as unknown;
    let extra: BindNode[] = [];
    if (Array.isArray(declared)) {
      extra = (declared as Array<string | { path: string; label?: string }>)
        .map((d) => {
          if (typeof d === "string" && d.trim()) return field(d.trim(), d.trim().split(".").pop()!);
          if (d && typeof d === "object" && typeof (d as { path?: unknown }).path === "string" && (d as { path: string }).path.trim()) {
            const p = (d as { path: string }).path.trim();
            return field(p, (d as { label?: string }).label?.trim() || p.split(".").pop()!);
          }
          return null;
        })
        .filter(Boolean) as BindNode[];
    }
    const live = lastOutputs ? liveTreeFor(id, lastOutputs) : null;
    // Live replaces curated when available — no duplicate status/body, no confusion.
    let tree: BindNode[];
    if (live && live.length > 0) {
      tree = [...live, ...extra.filter((e) => !live.some((l) => l.path === e.path))];
    } else {
      tree = extra.length ? [...curated, ...extra] : [...curated];
    }
    return {
      id,
      label: def?.displayName ?? type,
      tree,
    };
  });
}
