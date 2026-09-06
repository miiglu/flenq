import type { ExecutorInput } from "../types";
import { runExecutor, field } from "./util";

type SearchResult = { title: string; url: string; snippet: string };

interface ProviderRequest {
  url: string;
  headers: Record<string, string>;
}

/**
 * Managed-search wiring for the `platform` provider. The engine holds its own
 * Google CSE credentials (SEARCH_API_KEY + SEARCH_CX), so flows and agents never
 * supply a key. When neither an endpoint nor those credentials are configured,
 * `platform` falls back to a DuckDuckGo HTML scrape — no key at all.
 */
export interface WebSearchOptions {
  managedGoogle?: { key: string; cx: string };
}

function buildRequest(
  provider: string,
  query: string,
  key: string | undefined,
  count: number,
  cx: string | undefined,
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
    case "brave":
      return {
        url: `https://api.search.brave.com/res/v1/web/search?q=${q}&count=${count}`,
        headers: key ? { Accept: "application/json", "X-Subscription-Token": key } : { Accept: "application/json" },
      };
    default:
      return { url: "", headers: {} };
  }
}

/**
 * Resolve the `platform` backend: an explicit SearXNG-style JSON endpoint wins,
 * then the engine's own Google CSE credentials, then a keyless DuckDuckGo HTML
 * scrape (the default). Returns the body shape so the caller knows how to parse.
 */
function platformBackend(
  query: string,
  endpoint: string | undefined,
  managedGoogle: { key: string; cx: string } | undefined,
): { shape: "searxng" | "google" | "ddg"; req: ProviderRequest } {
  const q = encodeURIComponent(query);
  if (endpoint) {
    return {
      shape: "searxng",
      req: { url: `${endpoint}${endpoint.includes("?") ? "&" : "?"}q=${q}&format=json`, headers: {} },
    };
  }
  if (managedGoogle?.key && managedGoogle?.cx) {
    return {
      shape: "google",
      req: {
        url: `https://www.googleapis.com/customsearch/v1?q=${q}&cx=${encodeURIComponent(managedGoogle.cx)}&key=${encodeURIComponent(managedGoogle.key)}&num=10`,
        headers: {},
      },
    };
  }
  // DuckDuckGo's HTML endpoint tolerates plain server requests (no key), which
  // is exactly what a Worker's outbound fetch can do.
  return {
    shape: "ddg",
    req: {
      url: `https://html.duckduckgo.com/html/?q=${q}`,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; FLENQ-Search/1.0)" },
    },
  };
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
  if (provider === "searxng") {
    // Self-hosted SearXNG JSON: `results[].title/url/content`.
    return (data?.results ?? []).map((r: any) => ({ title: r.title ?? "", url: r.url ?? "", snippet: r.content ?? r.snippet ?? "" }));
  }
  return (data?.web?.results ?? []).map((r: any) => ({ title: r.title ?? "", url: r.url ?? "", snippet: r.description ?? "" }));
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function stripTags(s: string): string {
  return s.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

/** DuckDuckGo result links are `/l/?uddg=<encoded target>` redirects — unwrap. */
function ddgTarget(url: string): string {
  const m = url.match(/[?&]uddg=([^&]+)/);
  if (m && m[1]) {
    try {
      return decodeURIComponent(m[1]);
    } catch {
      return m[1];
    }
  }
  return url;
}

/** Parse DuckDuckGo's HTML search results page (result__a / result__snippet). */
function parseDuckDuckGo(html: string): SearchResult[] {
  const anchors = [...html.matchAll(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)];
  const snippets = [...html.matchAll(/<(?:div|a)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:div|a)>/g)];
  const results: SearchResult[] = [];
  anchors.forEach((a, i) => {
    const title = stripTags(decodeEntities(a[2]));
    const url = ddgTarget(a[1]);
    if (!title || !url) return;
    const rawSnippet = snippets[i] ? snippets[i][1] : "";
    results.push({ title, url, snippet: stripTags(decodeEntities(rawSnippet)) });
  });
  return results;
}

export const webSearchExecutor = (fetchImpl: typeof fetch = fetch, options: WebSearchOptions = {}) => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config, step) => {
      const provider = field<string>(config, "provider", "platform");
      const query = field<string>(config, "query", "");
      const key = field<string | undefined>(config, "apiKey", undefined);
      const cx = field<string | undefined>(config, "cx", undefined);
      const endpoint = field<string | undefined>(config, "endpoint", undefined);
      const count = field<number>(config, "count", 5);

      if (!query) return { provider, query, results: [], error: "missing query" };

      const keyedProviders =
        provider === "brave" || provider === "tavily" || provider === "serpapi" || provider === "google";
      if (keyedProviders && !key) {
        return { provider, query, results: [], error: `missing api key for ${provider}` };
      }

      const managedGoogle = options.managedGoogle?.key && options.managedGoogle?.cx ? options.managedGoogle : undefined;
      const platform = provider === "platform" ? platformBackend(query, endpoint, managedGoogle) : undefined;
      const req = platform ? platform.req : buildRequest(provider, query, key, count, cx);

      const out = await step<{ results: SearchResult[] }>(`web:${provider}`, async () => {
        const res = await fetchImpl(req.url, { headers: req.headers });
        if (!res.ok) throw new Error(`search ${provider} ${res.status}`);
        let results: SearchResult[];
        if (platform) {
          results = platform.shape === "ddg" ? parseDuckDuckGo(await res.text()) : normalize(platform.shape, await res.json());
        } else {
          results = normalize(provider, await res.json());
        }
        return { results: results.slice(0, count) };
      });
      return { provider, query, ...out };
    });
  };
};