import { FlowGraph, createLogger, deployInstanceId } from "@flenq/shared";
import type { ApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { HttpError } from "../../lib/errors";
import * as repo from "./telegram.repo";
import { createSecretService, resolveConnectionSecretValue } from "../secrets/secrets.service";
import { createInstanceService, controlInstanceService } from "../instances/instance.service";
import { getInstance } from "../instances/instance.repo";
import { getAgent } from "../agents/agent.repo";

const log = createLogger({ service: "api" });

const DEFAULT_TELEGRAM_API_BASE = "https://api.telegram.org";
const WEBHOOK_SECRET_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

function makeWebhookSecret(): string {
  const out = new Array<string>(32);
  const rnd = crypto.getRandomValues(new Uint8Array(32));
  for (let i = 0; i < 32; i++) out[i] = WEBHOOK_SECRET_ALPHABET[rnd[i]! % WEBHOOK_SECRET_ALPHABET.length]!;
  return out.join("");
}

function normalizeChatSessionId(sessionId: string): string {
  return sessionId.startsWith("tg:") ? sessionId : `tg:${sessionId}`;
}

/** Strip only characters that would break the `bot<token>` URL path segment.
 *  Telegram tokens are base64url: the alphabet part may legitimately contain
 *  `-` and `_`, so those are preserved — stripping them corrupted valid tokens
 *  and produced false "invalid token" errors on getMe. */
function botTokenSafe(token: string): string {
  return token.replace(/[^A-Za-z0-9_:\-.]/g, "");
}

async function getMe(botToken: string, apiBase: string) {
  const res = await fetch(`${apiBase}/bot${botToken}/getMe`);
  if (!res.ok) return null;
  const data = (await res.json()) as {
    ok?: boolean;
    result?: { id?: number; username?: string | null; first_name?: string | null };
  };
  if (!data.ok) return null;
  return data.result ?? null;
}

async function proxyToConnector(env: Env, path: string, body: unknown) {
  if (!env.TELEGRAM_CONNECTOR) throw new HttpError(501, "TELEGRAM_CONNECTOR binding is not configured");
  const res = await env.TELEGRAM_CONNECTOR.fetch(`https://connector-telegram${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-flenq-internal-token": env.INTERNAL_TOKEN ?? "" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, "Telegram connector error", { details: data });
  return data;
}

/**
 * Stamp `connectionId` (+ `channel: "telegram"`) onto every egress chat node
 * that belongs to this bot — the outbound half of flow-level wiring. Covers
 * `chat_output` nodes whose channel is unset or already telegram, and standalone
 * `telegram_output` nodes (pinned channel). Other-channel nodes are left
 * untouched. The agent's saved `flowGraph` stays clean; only the deployed
 * instance snapshot gets the stamp.
 */
export function stampTelegramOutputs(flowGraph: unknown, connectionId: string): unknown {
  const parsed = FlowGraph.safeParse(flowGraph);
  if (!parsed.success) return flowGraph;
  return {
    nodes: parsed.data.nodes.map((n) => {
      if (n.type === "telegram_output") {
        return { ...n, config: { ...n.config, connectionId } };
      }
      if (n.type !== "chat_output") return n;
      const channel = (n.config as { channel?: unknown })?.channel;
      if (channel !== undefined && channel !== "telegram") return n;
      return { ...n, config: { ...n.config, channel: "telegram", connectionId } };
    }),
    edges: parsed.data.edges,
  };
}

export type TelegramConnectionView = {
  id: string;
  ownerId: string;
  name: string;
  type: "telegram";
  scope: string;
  bot: { id: number | null; username: string | null; name: string | null };
  linked: { agentId: string | null; instanceId: string } | null;
  webhookUrl: string | null;
  status: "connected" | "configured";
  createdAt: string;
  updatedAt: string;
};

function toView(env: Env, conn: { id: string; ownerId: string; name: string; scope?: string | null; config: unknown; createdAt: string; updatedAt: string }): TelegramConnectionView {
  const config = (conn.config ?? {}) as { bot?: TelegramConnectionView["bot"] | null; instanceId?: unknown; agentId?: unknown };
  const instanceId = typeof config.instanceId === "string" ? config.instanceId : null;
  return {
    id: conn.id,
    ownerId: conn.ownerId,
    name: conn.name,
    type: "telegram",
    scope: conn.scope ?? "generic",
    bot: config.bot ?? { id: null, username: null, name: null },
    linked: instanceId ? { agentId: typeof config.agentId === "string" ? config.agentId : null, instanceId } : null,
    webhookUrl: env.WEBHOOK_ORIGIN ? `${env.WEBHOOK_ORIGIN.replace(/\/+$/, "")}/webhooks/${conn.id}` : null,
    status: instanceId ? "connected" : "configured",
    createdAt: conn.createdAt,
    updatedAt: conn.updatedAt,
  };
}

async function installWebhookBestEffort(env: Env, connectionId: string) {
  if (!env.TELEGRAM_CONNECTOR) return;
  try {
    await proxyToConnector(env, "/install-webhook", { connectionId });
  } catch (e) {
    log.warn("telegram.install.retry", "webhook install failed — user can retry from UI", { connectionId, error: String(e) });
  }
}

export async function createTelegramService(
  db: ApiDb,
  env: Env,
  user: AuthUser,
  input: { name: string; botToken: string; agentId?: string },
) {
  const me = await getMe(botTokenSafe(input.botToken), env.TELEGRAM_API_BASE ?? DEFAULT_TELEGRAM_API_BASE).catch(() => null);
  if (!me) throw new HttpError(400, "Invalid bot token: Telegram getMe failed", { code: "invalid_token" });

  const connectionId = crypto.randomUUID();
  const conn = await repo.createTelegramConnection(db, {
    id: connectionId,
    ownerId: user.id,
    name: input.name,
    type: "telegram",
    scope: "generic",
    config: {
      bot: { id: me.id ?? null, username: me.username ?? null, name: me.first_name ?? null },
      instanceId: null,
      agentId: null,
    },
  } as never);

  await createSecretService(db, user, { name: "botToken", value: input.botToken, connectionId }, env.SECRETS_KEY);
  await createSecretService(db, user, { name: "webhookSecret", value: makeWebhookSecret(), connectionId }, env.SECRETS_KEY);

  if (input.agentId) {
    const view = await connectTelegramService(db, env, user, connectionId, { agentId: input.agentId });
    return view;
  }
  await installWebhookBestEffort(env, connectionId);
  return toView(env, conn);
}

export async function listTelegramService(db: ApiDb, env: Env, user: AuthUser) {
  const rows = await repo.listTelegramConnections(db, user.id);
  return rows.map((r) => toView(env, r as never));
}

export async function connectTelegramService(
  db: ApiDb,
  env: Env,
  user: AuthUser,
  id: string,
  input: { agentId: string },
): Promise<TelegramConnectionView> {
  const conn = await repo.getTelegramConnection(db, user.id, id);
  if (!conn) throw new HttpError(404, "Telegram connection not found");

  const agent = await getAgent(db, input.agentId);
  if (!agent || agent.ownerId !== user.id) throw new HttpError(404, "Agent not found");

  const stamped = stampTelegramOutputs(agent.flowGraph, id);
  const instance = await createInstanceService(db, env, user, {
    agentId: input.agentId,
    channel: "telegram",
    mode: "resume_or_create",
    flowGraph: stamped,
  });

  const updated = await repo.updateTelegramConnection(db, user.id, id, {
    config: {
      ...((conn.config ?? {}) as object),
      agentId: input.agentId,
      instanceId: instance.id,
    },
  } as never);

  await installWebhookBestEffort(env, id);
  return toView(env, updated ?? conn);
}

export async function installWebhookService(db: ApiDb, env: Env, user: AuthUser, id: string) {
  const conn = await repo.getTelegramConnection(db, user.id, id);
  if (!conn) throw new HttpError(404, "Telegram connection not found");
  const data = await proxyToConnector(env, "/install-webhook", { connectionId: id });
  return { ok: true, ...(data as object) };
}

export async function webhookStatusService(db: ApiDb, env: Env, user: AuthUser, id: string) {
  const conn = await repo.getTelegramConnection(db, user.id, id);
  if (!conn) throw new HttpError(404, "Telegram connection not found");
  const data = await proxyToConnector(env, "/webhook-status", { connectionId: id });
  return { ok: true, ...(data as object) };
}

export async function testTelegramService(
  db: ApiDb,
  env: Env,
  user: AuthUser,
  id: string,
  input: { chat: { sessionId: string }; text?: string },
) {
  const conn = await repo.getTelegramConnection(db, user.id, id);
  if (!conn) throw new HttpError(404, "Telegram connection not found");
  const sessionId = normalizeChatSessionId(input.chat.sessionId);
  const data = await proxyToConnector(env, "/test", {
    connectionId: id,
    chat: { sessionId },
    ...(input.text ? { text: input.text } : {}),
  });
  return { ok: true, ...(data as object) };
}

export async function deleteTelegramService(db: ApiDb, env: Env, user: AuthUser, id: string) {
  const conn = await repo.getTelegramConnection(db, user.id, id);
  if (!conn) throw new HttpError(404, "Telegram connection not found");
  const config = (conn.config ?? {}) as { instanceId?: unknown };
  if (typeof config.instanceId === "string") {
    try {
      await controlInstanceService(db, env, user, config.instanceId, "terminate");
    } catch (e) {
      log.warn("telegram.delete.terminate", "instance terminate skipped", { connectionId: id, error: String(e) });
    }
  }
  await repo.deleteTelegramConnection(db, user.id, id);
  return { ok: true };
}

/** Platform-internal resolver — answers the connector's `POST /internal/connectors/telegram/resolve`. */
export async function resolveTelegramConnectionService(db: ApiDb, env: Env, connectionId: string, sessionId?: string) {
  const conn = await repo.getTelegramConnection(db, undefined, connectionId);
  if (!conn) return null;
  const config = (conn.config ?? {}) as { instanceId?: unknown; agentId?: unknown };
  const botToken = await resolveConnectionSecretValue(db, conn.ownerId, conn.id, "botToken", env.SECRETS_KEY);
  const webhookSecret = await resolveConnectionSecretValue(db, conn.ownerId, conn.id, "webhookSecret", env.SECRETS_KEY);
  if (!botToken || !webhookSecret) {
    log.warn("telegram.resolve.incomplete", "telegram connection missing secrets", { connectionId });
    return null;
  }

  // Per-chat isolation (1b): with a `tg:<chatId>` session the connector gets a
  // DEDICATED instance for that chat (deterministic `flow-<agentId>-<sessionId>`),
  // provisioned on first contact and reused forever after. The connection-level
  // (flow) instance stays as the no-session fallback.
  let instanceId: string | undefined;
  if (sessionId) {
    const agentId = typeof config.agentId === "string" ? config.agentId : undefined;
    if (!agentId) {
      log.warn("telegram.resolve.unlinked", "session-scoped resolve on unlinked connection", { connectionId, sessionId });
      return null;
    }
    const normSessionId = normalizeChatSessionId(sessionId);
    instanceId = deployInstanceId(agentId, normSessionId);
    const existing = await getInstance(db, instanceId);
    if (!existing || !existing.active) {
      // Provision (or reactivate) the per-chat instance with the telegram-stamped
      // graph, mirroring connectTelegramService. Owner-scoped to the connection owner.
      const agent = await getAgent(db, agentId);
      if (!agent) {
        log.warn("telegram.resolve.no-agent", "linked agent missing", { connectionId, agentId });
        return null;
      }
      const owner: AuthUser = { id: conn.ownerId, role: "developer" };
      const stamped = stampTelegramOutputs(agent.flowGraph, connectionId);
      try {
        await createInstanceService(db, env, owner, {
          agentId,
          channel: "telegram",
          mode: "resume_or_create",
          flowGraph: stamped,
          sessionId: normSessionId,
        });
      } catch (e) {
        log.warn("telegram.resolve.provision.failed", "per-chat instance provisioning failed; retrying next message", {
          trace: "telegram.resolve",
          connectionId,
          sessionId: normSessionId,
          instanceId,
          agentId,
          error: String(e),
        });
        return { instanceId, botToken, webhookSecret } as { instanceId: string; botToken: string; webhookSecret: string };
      }
    }
  } else {
    instanceId = typeof config.instanceId === "string" ? config.instanceId : undefined;
  }

  return {
    instanceId,
    botToken,
    webhookSecret,
  } as { instanceId?: string; botToken: string; webhookSecret: string };
}