import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field } from "./util";

type SearchResult = { title: string; url: string; snippet: string };

interface ProviderRequest {
  url: string;
  headers: Record<string, string>;
}

function buildRequest(
  provider: string,
  query: string,
  key: string | undefined,
  count: number,
  cx?: string,
  endpoint?: string,
): ProviderRequest {
  const q = encodeURIComponent(query);
  switch (provider) {
    case "tavily":
      return {
        url: `https://api.tavily.com/search?query=${q}&max_results=${count}`,
        headers: key ? { Authorization: `Bearer ${key}` } : {},
      };
    case "serpapi":
      return {
        url: `https://serpapi.com/search.json?q=${q}&num=${count}${key ? `&api_key=${encodeURIComponent(key)}` : ""}`,
        headers: {},
      };
    case "google":
      return {
        url: `https://www.googleapis.com/customsearch/v1?q=${q}&cx=${encodeURIComponent(cx ?? "")}&key=${encodeURIComponent(key ?? "")}&num=${count}`,
        headers: {},
      };
    case "platform":
      return {
        url: endpoint ?? "",
        headers: key ? { Authorization: `Bearer ${key}` } : {},
      };
    case "brave":
    default:
      return {
        url: `https://api.search.brave.com/res/v1/web/search?q=${q}&count=${count}`,
        headers: key ? { Accept: "application/json", "X-Subscription-Token": key } : { Accept: "application/json" },
      };
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function normalize(provider: string, data: any): SearchResult[] {
  if (provider === "tavily") {
    return (data?.results ?? []).map((r: any) => ({ title: r.title ?? "", url: r.url ?? "", snippet: r.content ?? "" }));
  }
  if (provider === "serpapi") {
    return (data?.organic_results ?? []).map((r: any) => ({ title: r.title ?? "", url: r.link ?? "", snippet: r.snippet ?? "" }));
  }
  if (provider === "google") {
    return (data?.items ?? []).map((r: any) => ({ title: r.title ?? "", url: r.link ?? "", snippet: r.snippet ?? "" }));
  }
  return (data?.web?.results ?? []).map((r: any) => ({ title: r.title ?? "", url: r.url ?? "", snippet: r.description ?? "" }));
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export const webSearchExecutor = (fetchImpl: typeof fetch = fetch) => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config, step) => {
      const provider = field<string>(config, "provider", "brave");
      const query = field<string>(config, "query", "");
      const key = field<string | undefined>(config, "apiKey", undefined);
      const cx = field<string | undefined>(config, "cx", undefined);
      const endpoint = field<string | undefined>(config, "endpoint", undefined);
      const count = field<number>(config, "count", 5);

      if (!query) return { provider, query, results: [], error: "missing query" };
      if (provider === "platform") {
        if (!endpoint) return { provider, query, results: [], error: "managed search not configured" };
      } else if (!key) {
        return { provider, query, results: [], error: "missing api key" };
      }

      const req = buildRequest(provider, query, key, count, cx, endpoint);
      const out = await step<{ results: SearchResult[] }>(`web:${provider}`, async () => {
        const res = await fetchImpl(req.url, { headers: req.headers });
        if (!res.ok) throw new Error(`search ${provider} ${res.status}`);
        const data = await res.json();
        return { results: normalize(provider, data).slice(0, count) };
      });
      return { provider, query, ...out };
    });
  };
};
