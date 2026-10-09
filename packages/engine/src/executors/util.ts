import type { MediaAttachment } from "@flenq/shared";
import { kindFor } from "@flenq/shared";
import type { ExecutorInput, StepOptions } from "../types";

/**
 * Extract media attachments from an arbitrary block/tool result by SHAPE, not
 * by tool name — so no tool gets privileged treatment and anything that
 * produced media (browser screenshot, media.put, a future image_gen, search
 * image meta) surfaces the same way. Accepted forms:
 *   - a `{ media: [...] }` array of refs, and/or
 *   - a single object shaped like an attachment (url + storage key, or url +
 *     a media content type such as image/jpeg).
 * Page-sized or non-media objects (e.g. browser `navigate` returning a page
 * URL + title) are ignored.
 */
export function extractMedia(result: unknown): MediaAttachment[] {
  const out: MediaAttachment[] = [];
  const pushRef = (m: unknown): void => {
    if (!m || typeof m !== "object" || Array.isArray(m)) return;
    const o = m as Record<string, unknown>;
    if (typeof o.url !== "string" || !o.url) return;
    const contentType = typeof o.contentType === "string" ? o.contentType : undefined;
    // Engine-owned R2 media keys are namespaced `media/...`; connector-inbound
    // attachments use `telegram/...`. Any other `{url, key}` shape (data rows,
    // achievement refs, misc records) is not media and is ignored so it never
    // rides along on every agent reply.
    const hasEngineKey =
      typeof o.key === "string" && (o.key.startsWith("media/") || o.key.startsWith("telegram/"));
    const isMediaMime = typeof contentType === "string" && /^(image|audio|video)\//i.test(contentType);
    if (!hasEngineKey && !isMediaMime) return;
    out.push({
      url: o.url,
      ...(hasEngineKey ? { key: o.key as string } : {}),
      ...(contentType ? { contentType } : {}),
      ...(typeof o.name === "string" && o.name ? { name: o.name } : {}),
      ...(typeof o.size === "number" ? { size: o.size } : {}),
      ...(typeof o.kind === "string" ? { kind: o.kind as MediaAttachment["kind"] } : {}),
      ...(typeof o.durationMs === "number" ? { durationMs: o.durationMs } : {}),
    });
  };
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const o = value as Record<string, unknown>;
    if (Array.isArray(o.media)) {
      for (const m of o.media) pushRef(m);
    }
    pushRef(o);
    // Recurse into nested object values too, so a node-output MAP nodeId → output
    // (or a wrapped result) still yields the media inside it.
    for (const value of Object.values(o)) visit(value);
  };
  visit(result);
  return dedupeMedia(out);
}

/** Keep the first occurrence of each media URL (order preserved). */
export function dedupeMedia(media: MediaAttachment[]): MediaAttachment[] {
  const seen = new Set<string>();
  const out: MediaAttachment[] = [];
  for (const m of media) {
    if (seen.has(m.url)) continue;
    seen.add(m.url);
    out.push({
      ...m,
      kind: m.kind ?? kindFor(m.contentType, m.name),
    });
  }
  return out;
}

/** Resolve a config field, defaulting missing/blank values. */
export function field<T>(config: Record<string, unknown>, name: string, fallback: T): T {
  const v = config[name];
  if (v === undefined || v === null || v === "") return fallback;
  return v as T;
}

/** Guard: fail fast if a required field is absent. */
export function requireField(config: Record<string, unknown>, name: string): asserts config is Record<string, unknown> {
  const v = config[name];
  if (v === undefined || v === null || v === "") {
    const hint = name === "url"
      ? " — http_request requires a full url (e.g. https://example.com); if you meant to search the web, use web_search with a query parameter instead."
      : "";
    throw new Error(`Missing required property "${name}"${hint}`);
  }
}

/** Wrap an async fn with an error → {success:false} style so the interpreter journals it. */
export async function runExecutor(
  input: ExecutorInput,
  fn: (config: Record<string, unknown>, step: ExecutorInput["step"]) => Promise<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  if (input.signal.aborted) {
    throw new Error(`Node ${input.nodeType} aborted`);
  }
  // Retry policy lives in ONE place: the block's inspector config, executed by
  // the durable step (Cloudflare Workflows step.do). limit 0 must be passed
  // explicitly — omitting the config would fall back to CF's default of 5
  // retries + 10s exponential backoff, which no block asked for.
  const cfg = input.config;
  const limit = Math.max(0, Math.min(5, Number(cfg.retryCount ?? 0) || 0));
  const opts: StepOptions = {
    nodeId: input.nodeId,
    retries: {
      limit,
      delay: 1000,
      backoff: cfg.retryBackoff === "exponential" ? "exponential" : "constant",
    },
  };
  const timeout = typeof cfg.stepTimeout === "string" ? cfg.stepTimeout.trim() : "";
  if (timeout) opts.timeout = timeout;
  return input.step(`${input.nodeType}:${input.nodeId}`, () => fn(cfg, input.step), opts);
}
