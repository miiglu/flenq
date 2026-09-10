/**
 * Connection + secret resolution (`connector-telegram-v1.md` §4/§6.2). Secrets
 * live in the API's D1 (`secrets` table, non-secret config in `connections`);
 * this Worker is a boundary that holds a token only for a single resolution and
 * never persists it. Mirrors the engine's `apiFlowResolver`/`apiSecretsResolver`
 * bridge: `x-flenq-internal-token`-gated, `https://api/internal/...` virtual
 * host over the `API` service binding.
 *
 * Results are cached per-isolate for a short TTL so a webhook burst (or a rapid
 * `/send` fan-out) does not hammer the API per message. The secret may be
 * rotated mid-flight at most a minute late — acceptable for a channel bridge.
 */
import { createLogger } from "@flenq/shared";
import type { Env } from "./env";

const log = createLogger({ service: "connector-telegram" });

export interface TelegramConnection {
  connectionId: string;
  /** Installed-agent Workflow instance this connection routes inbound to. */
  instanceId?: string;
  /** BotFather token — used by this Worker at runtime only, never persisted. */
  botToken?: string;
  /** The `secret_token` this webhook was installed with. */
  webhookSecret?: string;
}

export interface ConnectionResolver {
  resolve(connectionId: string): Promise<TelegramConnection | null>;
}

const CACHE_TTL_MS = 60_000;

/** Per-isolate cache: connectionId → { value, expiresAt }. */
const cache = new Map<string, { value: TelegramConnection | null; expiresAt: number }>();

/** Test/ops hook: clear the in-isolate resolution cache. */
export function clearConnectionCache(): void {
  cache.clear();
}

function readCache(id: string, now = Date.now()): TelegramConnection | null | undefined {
  const entry = cache.get(id);
  if (!entry) return undefined;
  if (entry.expiresAt < now) {
    cache.delete(id);
    return undefined;
  }
  return entry.value;
}

function writeCache(id: string, value: TelegramConnection | null): void {
  cache.set(id, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

/**
 * Resolves a Telegram connection + its secrets over the `API` service binding.
 * The API answers 404 for unknown ids and 200 with the (masked) connection
 * otherwise; it returns no `instanceId` when the connection is provisioned but
 * not yet wired to an installed agent.
 */
export function apiConnectionResolver(env: Env): ConnectionResolver {
  return {
    async resolve(connectionId) {
      const cached = readCache(connectionId);
      if (cached !== undefined) return cached;
      if (!env.API) {
        log.warn("connection.resolve.no-api", "connector has no API service binding", { connectionId });
        writeCache(connectionId, null);
        return null;
      }
      try {
        const res = await env.API.fetch(`https://api/internal/connectors/telegram/resolve`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-flenq-internal-token": env.INTERNAL_TOKEN,
          },
          body: JSON.stringify({ connectionId }),
        });
        if (res.status === 404) {
          writeCache(connectionId, null);
          return null;
        }
        if (!res.ok) {
          throw new Error(`connection resolve failed: ${res.status}`);
        }
        const body = (await res.json()) as Record<string, unknown>;
        const value: TelegramConnection = {
          connectionId,
          instanceId: typeof body.instanceId === "string" ? body.instanceId : undefined,
          botToken: typeof body.botToken === "string" ? body.botToken : undefined,
          webhookSecret: typeof body.webhookSecret === "string" ? body.webhookSecret : undefined,
        };
        writeCache(connectionId, value);
        return value;
      } catch (err) {
        log.error("connection.resolve.failed", "error resolving telegram connection", {
          connectionId,
          error: err instanceof Error ? err.message : String(err),
        });
        writeCache(connectionId, null);
        return null;
      }
    },
  };
}

/** Default resolver the worker paths use (testable via injected resolver). */
export function resolveConnection(env: Env, connectionId: string): Promise<TelegramConnection | null> {
  return apiConnectionResolver(env).resolve(connectionId);
}