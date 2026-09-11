import type { Fetcher } from "@cloudflare/workers-types";
import type { FlowGraph } from "@flenq/shared";
import { createLogger } from "@flenq/shared";

const log = createLogger({ service: "engine" });

/** Resolves a saved sub-flow id → its graph at run time (for the `callFlow` seam). */
export type FlowResolver = (id: string, ownerId?: string) => Promise<FlowGraph | null>;

/**
 * Resolves a `userFlows` sub-flow over the `API` service binding (engine DB ≠
 * api D1; the api owns the `userFlows` table). Mirrors `apiSecretsResolver`:
 * ownership is enforced via `x-owner-id` so one instance cannot resolve another
 * owner's functions. Falls back to `null` when no `API` binding is present.
 */
export function apiFlowResolver(
  env: { API?: Fetcher; INTERNAL_TOKEN?: string },
  defaultOwnerId?: string,
): FlowResolver {
  return async (id, ownerId) => {
    const scoped = ownerId ?? defaultOwnerId;
    if (!env.API) {
      log.warn("flow.resolve.no-api", "engine has no API service binding", { flow: id, ownerId: scoped });
      return null;
    }
    const headers: Record<string, string> = {};
    if (scoped) headers["x-owner-id"] = scoped;
    if ((env as Record<string, unknown>)["INTERNAL_TOKEN"]) headers["x-flenq-internal-token"] = String((env as Record<string, unknown>)["INTERNAL_TOKEN"]);
    const res = await env.API.fetch(`https://api/internal/flows/${encodeURIComponent(id)}`, { headers });
    if (res.status === 404) {
      log.warn("flow.resolve.404", "API answered 404 for flow", { flow: id, ownerId: scoped });
      return null;
    }
    if (!res.ok) throw new Error(`flow resolve failed: ${res.status}`);
    const data = (await res.json()) as { graph: unknown };
    return data.graph as FlowGraph;
  };
}

/**
 * Resolver for the TOP-LEVEL agent graph (`agents.flowGraph`). This is the
 * edit-flow propagation seam: every deployed (parked) turn re-reads the agent's
 * CURRENT canvas from the API so edits in the editor reach live instances
 * immediately. Falls back to `null` (caller uses the provisioning snapshot)
 * when the API is absent, the agent is gone (404), or the fetch fails.
 */
export function apiAgentGraphResolver(
  env: { API?: Fetcher; INTERNAL_TOKEN?: string },
  defaultOwnerId?: string,
): (agentId: string, ownerId?: string) => Promise<FlowGraph | null> {
  return async (agentId, ownerId) => {
    const scoped = ownerId ?? defaultOwnerId;
    if (!env.API) {
      log.warn("agent-graph.resolve.no-api", "engine has no API service binding", { agentId, ownerId: scoped });
      return null;
    }
    const headers: Record<string, string> = {};
    if (scoped) headers["x-owner-id"] = scoped;
    if ((env as Record<string, unknown>)["INTERNAL_TOKEN"]) headers["x-flenq-internal-token"] = String((env as Record<string, unknown>)["INTERNAL_TOKEN"]);
    const res = await env.API.fetch(`https://api/internal/agents/${encodeURIComponent(agentId)}`, { headers });
    if (!res.ok) {
      if (res.status === 404) {
        log.warn("agent-graph.resolve.404", "API answered 404 for agent", { agentId, ownerId: scoped });
      } else {
        log.warn("agent-graph.resolve.failed", "API answered non-ok for agent", { agentId, ownerId: scoped, status: res.status });
      }
      return null;
    }
    const data = (await res.json()) as { flowGraph?: unknown };
    return (data.flowGraph as FlowGraph) ?? null;
  };
}
