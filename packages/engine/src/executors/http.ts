import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field, requireField } from "./util";

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

/**
 * HTTP executor — plain fetch (spec §9.1). `url`, `method`, `headers`, and
 * `body` come from resolved config. `body`/`headers` may be JSON strings or
 * objects.
 */
export const httpExecutor: Executor = async (input: ExecutorInput): Promise<Record<string, unknown>> => {
  return runExecutor(input, async (config, step) => {
    requireField(config, "url");
    const url = field<string>(config, "url", "");
    const method = (field<string>(config, "method", "GET").toUpperCase());
    if (!METHODS.has(method)) throw new Error(`Unsupported HTTP method "${method}"`);
    const headers = normalizeObject(config.headers);
    const body = normalizeBody(config.body, method);
    const maxSeconds = field<number>(config, "maxSeconds", 30);

    return step(url, async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), maxSeconds * 1_000);
      try {
        const res = await fetch(url, {
          method,
          headers,
          body,
          signal: controller.signal,
        });
        const text = await res.text();
        let json: unknown;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = text;
        }
        return {
          status: res.status,
          ok: res.ok,
          headers: Object.fromEntries(res.headers.entries()),
          body: json,
        };
      } finally {
        clearTimeout(timer);
      }
    });
  });
};

function normalizeObject(v: unknown): Record<string, string> {
  if (!v) return {};
  if (typeof v === "string") {
    try {
      const parsed = JSON.parse(v);
      return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, string>) : {};
    } catch {
      return {};
    }
  }
  if (typeof v === "object") return v as Record<string, string>;
  return {};
}

function normalizeBody(body: unknown, method: string): string | undefined {
  if (method === "GET" || method === "DELETE") return undefined;
  if (body === undefined || body === null || body === "") return undefined;
  if (typeof body === "string") return body;
  return JSON.stringify(body);
}
