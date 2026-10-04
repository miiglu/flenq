/**
 * Web Search adapter — routes the `platform` web_search provider through
 * Cloudflare's Web Search API on the `AI` binding (`env.AI.websearch`). The
 * account's AI Gateway (FLENQ_AI_GATEWAY, default "default") holds the
 * billing credits or BYOK provider key, so flows and agents never carry a
 * search key. Legacy fallbacks (engine Google CSE credentials, keyless
 * DuckDuckGo scrape) stay inside the executor for setups without the binding.
 */
import type { WebSearchOptions, WebSearchRequest } from "@flenq/engine";
import type { Env } from "../env";

/** Installed workers-types predate `websearch`; narrow-cast the binding. */
type WebsearchBinding = {
  websearch(opts: WebSearchRequest & { gatewayId: string }): Promise<Response>;
};

export function searchAdapter(env: Env): WebSearchOptions | undefined {
  const managedGoogle =
    env.SEARCH_API_KEY && env.SEARCH_CX ? { key: env.SEARCH_API_KEY, cx: env.SEARCH_CX } : undefined;
  if (!env.AI) return managedGoogle ? { managedGoogle } : undefined;
  const ai = env.AI as unknown as WebsearchBinding;
  const gatewayId = env.FLENQ_AI_GATEWAY || "default";
  return {
    ...(managedGoogle ? { managedGoogle } : {}),
    websearch: async (req: WebSearchRequest) => {
      const res = await ai.websearch({ gatewayId, ...req });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`web search ${res.status}${body ? `: ${body.slice(0, 300)}` : ""}`);
      }
      return res.json();
    },
  };
}
