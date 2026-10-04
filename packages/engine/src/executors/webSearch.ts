import type { ExecutorInput } from "../types";
import { runExecutor, field } from "./util";

type SearchResult = { title: string; url: string; snippet: string };

interface ProviderRequest {
  url: string;
  headers: Record<string, string>;
}

/** Cloudflare Web Search request (Workers binding: `env.AI.websearch`). */
export interface WebSearchRequest {
  query: string;
  provider?: string;
  limit?: number;
  byokAlias?: string;
}

/**
 * Managed-search wiring for the `platform` provider. The default backend is
 * Cloudflare's Web Search API (`websearch`, routed through an AI Gateway that
 * holds the credits/BYOK key), so flows and agents never supply a key. An
 * explicit SearXNG endpoint still wins, and legacy fallbacks (engine Google CSE
 * credentials, then a keyless DuckDuckGo HTML scrape) remain for setups
 * without the AI binding.
 */
export interface WebSearchOptions {
  managedGoogle?: { key: string; cx: string };
  /** Cloudflare Web Search via `env.AI.websearch`, injected by the worker. */
  websearch?: (req: WebSearchRequest) => Promise<unknown>;
}

/** DDG can answer a server IP with an anti-bot interstitial instead of results. */
const ANTI_BOT_RE = /anomaly|captcha|verify\s+you\s+are\s+\w+|access\s+denied|our\s+systems\s+have\s+detected\s+unusual/i;
const BLOCKED_MSG =
  "the default search provider blocked automated requests — configure the engine's managed Google credentials (SEARCH_API_KEY/SEARCH_CX) or a SearXNG endpoint";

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
 * Resolve the legacy `platform` backend: an explicit SearXNG-style JSON
 * endpoint wins, then the engine's own Google CSE credentials, then a keyless
 * DuckDuckGo HTML scrape. (Cloudflare Web Search sits above all three and is
 * handled before this is called.) Returns the body shape so the caller knows
 * how to parse.
 */
function platformBackend(
  query: string,
  endpoint: string | undefined,
  managedGoogle: { key: string; cx: string } | undefined,
  language: string | undefined,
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
        url: `https://www.googleapis.com/customsearch/v1?q=${q}&cx=${encodeURIComponent(managedGoogle.cx)}&key=${encodeURIComponent(managedGoogle.key)}&num=10${language ? `&lr=lang_${encodeURIComponent(language)}` : ""}`,
        headers: {},
      },
    };
  }
  // DuckDuckGo's HTML endpoint tolerates plain server requests (no key), which
  // is exactly what a Worker's outbound fetch can do. `kl` scopes the result
  // language when one is requested (e.g. en, fr, us-en).
  return {
    shape: "ddg",
    req: {
      url: `https://html.duckduckgo.com/html/?q=${q}${language ? `&kl=${encodeURIComponent(language)}` : ""}`,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; FLENQ-Search/1.0)", Accept: "text/html,application/xhtml+xml" },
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
  if (provider === "websearch") {
    // Cloudflare Web Search: `items[].url/title/description`.
    return (data?.items ?? []).map((r: any) => ({ title: r.title ?? "", url: r.url ?? "", snippet: r.description ?? "" }));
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

/**
 * Parse DuckDuckGo's HTML results page. DuckDuckGo's markup has drifted between
 * `result__a` and `result__title` anchor classes over time, so both are matched.
 * Pagination (`result--more`), non-http targets and duplicates are dropped, and
 * titles are whitespace-collapsed so nested `<b>` emphasis (`Title <b>One</b>`)
 * doesn't leave stray spaces.
 */
function parseDuckDuckGo(html: string): SearchResult[] {
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  const snippetElements: string[] = [];

  const snippets = [...html.matchAll(/<(?:div|span|a)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span|a)>/g)];
  snippets.forEach((m) => {
    const s = stripTags(decodeEntities(m[1]));
    if (s) snippetElements.push(s);
  });

  const anchors = [...html.matchAll(/<a[^>]*class="([^"]*)"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)];
  let snippetIndex = 0;
  for (const a of anchors) {
    const cls = a[1];
    if (!/(?:result__a|result__title)/.test(cls)) continue;
    if (/\bresult--more\b|\bresult__check\b/.test(cls)) continue;
    const title = stripTags(decodeEntities(a[3]));
    if (!title) continue;
    const url = ddgTarget(a[2].replace(/&amp;/g, "&"));
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    results.push({
      title,
      url,
      snippet: snippetElements[snippetIndex++] ?? "",
    });
  }
  return results;
}

export const webSearchExecutor = (fetchImpl: typeof fetch = fetch, options: WebSearchOptions = {}) => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config) => {
      const provider = field<string>(config, "provider", "platform");
      const query = field<string>(config, "query", "");
      const key = field<string | undefined>(config, "apiKey", undefined);
      const cx = field<string | undefined>(config, "cx", undefined);
      const endpoint = field<string | undefined>(config, "endpoint", undefined);
      const count = field<number>(config, "count", 5);
      const language = field<string | undefined>(config, "language", undefined);
      const searchProvider = field<string>(config, "searchProvider", "exa");
      const byokAlias = field<string | undefined>(config, "byokAlias", undefined);

      if (!query) return { provider, query, results: [], error: "missing query" };

      const keyedProviders =
        provider === "brave" || provider === "tavily" || provider === "serpapi" || provider === "google";
      if (keyedProviders && !key) {
        return { provider, query, results: [], error: `missing api key for ${provider}` };
      }

      const managedGoogle = options.managedGoogle?.key && options.managedGoogle?.cx ? options.managedGoogle : undefined;

      // Cloudflare Web Search is tried first on the `platform` provider: billing/BYOK
      // live on the AI Gateway, so flows and agents never hold a key. An explicit
      // SearXNG endpoint still wins. The gateway needs credits or a stored
      // provider key, so a failure here is expected on a bare account: fall back
      // to the keyless chain (engine Google CSE credentials, then DuckDuckGo) and
      // carry the managed reason along so the result says why it fell back.
      let managedError: string | undefined;
      if (provider === "platform" && !endpoint && options.websearch) {
        try {
          const data = await options.websearch({
            query: query.slice(0, 1024),
            provider: searchProvider,
            limit: Math.min(Math.max(count, 1), 10),
            ...(byokAlias ? { byokAlias } : {}),
          });
          const results = normalize("websearch", data).slice(0, count);
          if (results.length) return { provider, query, results };
          managedError = `${searchProvider} returned no results`;
        } catch (err) {
          if (byokAlias) throw err;
          managedError = err instanceof Error ? err.message : String(err);
        }
      }

      const platform = provider === "platform" ? platformBackend(query, endpoint, managedGoogle, language) : undefined;
      const req = platform ? platform.req : buildRequest(provider, query, key, count, cx);

      const res = await fetchImpl(req.url, { headers: req.headers });
      if (!res.ok) throw new Error(`search ${provider} ${res.status}`);
      let results: SearchResult[];
      if (platform) {
        if (platform.shape === "ddg") {
          const html = await res.text();
          results = parseDuckDuckGo(html);
          if (!results.length && ANTI_BOT_RE.test(html)) {
            return {
              provider,
              query,
              results: [],
              error: managedError
                ? `DuckDuckGo blocked the fallback search and the gateway search failed too (${managedError}) — load AI Gateway credits or store a provider key on the gateway`
                : BLOCKED_MSG,
            };
          }
        } else {
          results = normalize(platform.shape, await res.json());
        }
      } else {
        results = normalize(provider, await res.json());
      }
      return {
        provider,
        query,
        results: results.slice(0, count),
        ...(managedError ? { via: "fallback", note: managedError } : {}),
      };
    });
  };
};