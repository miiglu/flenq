/**
 * Engine→API bridge for the flow's `agents` row (docs/voice-builder-v1.md §3.1).
 * The engine owns runs/journals; the *api* owns flow drafts (`agents.flow_graph`).
 * No state DO for the draft — the builder DO keeps the row write-through so the
 * canvas always shows the true draft. Both calls are token-gated and ownership
 * is enforced by the api via `x-owner-id` (403 on mismatch).
 */
import type { Fetcher } from "@cloudflare/workers-types";
import type { FlowGraph } from "@flenq/shared";
import { createLogger } from "@flenq/shared";

const log = createLogger({ service: "engine" });

export interface BuiltFlowRow {
  id: string;
  ownerId: string;
  ownerName: string | null;
  name: string;
  flowGraph: FlowGraph;
  builderPrompt: string | null;
}

export interface FlowBridge {
  connected: boolean;
  load(): Promise<BuiltFlowRow | null>;
  save(flowGraph: FlowGraph): Promise<void>;
  create(name: string, builderPrompt?: string | null): Promise<{ id: string; name: string } | null>;
}

/** Build the bridge for one owner editing one flow. Empty draft (null) maps to
 *  `{ nodes: [], edges: [] }` so the builder starts from a blank canvas.
 */
export function createFlowBridge(
  env: { API?: Fetcher; INTERNAL_TOKEN?: string },
  ownerId: string,
  flowId: string,
): FlowBridge {
  if (!env.API) {
    log.warn("builder.bridge.no-api", "engine has no API service binding — builder cannot read/write flow");
    return {
      connected: false,
      load: async () => null,
      save: async () => {},
      create: async () => null,
    };
  }

  const headers: Record<string, string> = { "x-owner-id": ownerId };
  if (env.INTERNAL_TOKEN) headers["x-flenq-internal-token"] = env.INTERNAL_TOKEN;
  const url = `https://api/internal/agents/${encodeURIComponent(flowId)}`;

  return {
    connected: true,
    async load(): Promise<BuiltFlowRow | null> {
      const res = await env.API!.fetch(url, { headers });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`builder flow load failed: ${res.status}`);
      const data = (await res.json()) as BuiltFlowRow;
      return {
        ...data,
        ownerName: data.ownerName ?? null,
        flowGraph:
          data.flowGraph && Array.isArray((data.flowGraph as { nodes?: unknown }).nodes)
            ? (data.flowGraph as FlowGraph)
            : ({ nodes: [], edges: [] } as FlowGraph),
      };
    },
    async save(flowGraph: FlowGraph): Promise<void> {
      const res = await env.API!.fetch(url, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ flowGraph }),
      });
      if (!res.ok) {
        log.error("builder.bridge.save", "api rejected draft save", { flow: flowId, status: res.status });
        throw new Error(`builder flow save failed: ${res.status}`);
      }
    },
    async create(name: string, builderPrompt?: string | null): Promise<{ id: string; name: string } | null> {
      const res = await env.API!.fetch("https://api/internal/agents", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ name, ...(builderPrompt ? { builderPrompt } : {}) }),
      });
      if (res.status === 201) {
        return (await res.json()) as { id: string; name: string };
      }
      log.error("builder.bridge.create", "api rejected flow creation", { status: res.status });
      return null;
    },
  };
}