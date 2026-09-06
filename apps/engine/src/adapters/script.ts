import type { Fetcher } from "@cloudflare/workers-types";
import { createLogger } from "@flenq/shared";
import type { ResolvedScript, ScriptResolver } from "@flenq/engine";

const log = createLogger({ service: "engine" });

/**
 * Resolves a saved custom-script id → `{ code, timeoutMs }` over the `API`
 * service binding (engine DB ≠ api D1; the api owns the `scripts` table).
 * Mirrors `apiFlowResolver`: ownership is enforced via `x-owner-id` so one
 * instance cannot resolve another owner's scripts. Falls back to `null` when
 * no `API` binding is present.
 */
export function apiScriptResolver(
  env: { API?: Fetcher; INTERNAL_TOKEN?: string },
  defaultOwnerId?: string,
): ScriptResolver {
  return async (id) => {
    const scoped = defaultOwnerId;
    if (!env.API) {
      log.warn("script.resolve.no-api", "engine has no API service binding", { script: id, ownerId: scoped });
      return null;
    }
    const headers: Record<string, string> = {};
    if (scoped) headers["x-owner-id"] = scoped;
    if ((env as Record<string, unknown>)["INTERNAL_TOKEN"]) headers["x-flenq-internal-token"] = String((env as Record<string, unknown>)["INTERNAL_TOKEN"]);
    const res = await env.API.fetch(`https://api/internal/scripts/${encodeURIComponent(id)}`, { headers });
    if (res.status === 404) {
      log.warn("script.resolve.404", "API answered 404 for script", { script: id, ownerId: scoped });
      return null;
    }
    if (!res.ok) throw new Error(`script resolve failed: ${res.status}`);
    const data = (await res.json()) as ResolvedScript;
    return data;
  };
}