import { deployInstanceId } from "@flenq/shared";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { agents } from "../../db/schema";
import type { ApiDb } from "../../db/client";
import type { AuthUser } from "../../middleware/auth";
import { HttpError } from "../../lib/errors";
import type { Env } from "../../env";
import { createInstanceService } from "../instances/instance.service";
import * as repo from "./page.repo";

/** Brand/behavior config for a chat page (validated, tolerant of future keys). */
export const chatPageConfigSchema = z
  .object({
    name: z.string().max(64).optional(),
    greeting: z.string().max(200).optional(),
    suggestedPrompts: z.array(z.string().max(100)).max(8).optional(),
    media: z.boolean().optional(),
    voice: z.boolean().optional(),
    theme: z.object({ primary: z.string().max(9).optional() }).optional(),
  })
  .passthrough();

export type ChatPageVisibility = "public" | "unlisted" | "private";

const PAGE_ID_RE = /^[a-zA-Z0-9-]{1,48}$/;
const VISIBILITIES: ChatPageVisibility[] = ["public", "unlisted", "private"];

async function requirePage(db: ApiDb, user: AuthUser, id: string) {
  const page = await repo.getPage(db, id);
  if (!page) throw new HttpError(404, "Page not found");
  if (page.ownerId !== user.id) throw new HttpError(403, "Forbidden");
  return page;
}

/** Builder's chat pages (to discover an existing page for an agent in the editor). */
export async function listPagesService(db: ApiDb, user: AuthUser) {
  const rows = await repo.listPages(db, user.id);
  return rows.map((r) => ({
    id: r.id,
    agentId: r.agentId,
    published: r.published,
    instanceId: r.instanceId,
    visibility: r.visibility,
    domain: r.domain,
    name: typeof (r.config as Record<string, unknown>)?.name === "string" ? (r.config as Record<string, unknown>).name : undefined,
    updatedAt: r.updatedAt,
  }));
}

/**
 * Save a page as a **draft** (attach ≠ live). Never flips `published`/`instanceId`.
 */
export async function upsertPageService(
  db: ApiDb,
  user: AuthUser,
  input: {
    id: string;
    agentId: string;
    config?: Record<string, unknown>;
    visibility?: ChatPageVisibility;
    domain?: string | null;
  },
) {
  if (!PAGE_ID_RE.test(input.id)) throw new HttpError(400, "Invalid page id (letters, digits, dashes, ≤ 48 chars)");
  if (input.visibility && !VISIBILITIES.includes(input.visibility)) throw new HttpError(400, "Invalid visibility");
  const agentRows = await db.select().from(agents).where(eq(agents.id, input.agentId)).limit(1);
  const agent = agentRows[0];
  if (!agent) throw new HttpError(404, "Agent not found");
  if (agent.ownerId !== user.id) throw new HttpError(403, "Forbidden");

  const parsed = chatPageConfigSchema.safeParse(input.config ?? {});
  if (!parsed.success) throw new HttpError(400, `Invalid config: ${parsed.error.issues.map((i) => i.message).join("; ")}`);

  const existing = await repo.getPage(db, input.id);
  if (existing && existing.ownerId !== user.id) throw new HttpError(403, "Forbidden");

  const page = await repo.upsertPage(db, {
    id: input.id,
    ownerId: user.id,
    agentId: input.agentId,
    visibility: input.visibility ?? existing?.visibility ?? "public",
    domain: input.domain !== undefined ? input.domain : (existing?.domain ?? null),
    config: parsed.data,
    published: existing?.published ?? false,
  });
  return { page, published: page?.published ?? false };
}

/**
 * Publish = deploy. Idempotent: creates/resumes the parked base instance
 * `flow-<agentId>` and flips the page live. Saving stays draft until this runs.
 */
export async function publishPageService(db: ApiDb, env: Env, user: AuthUser, id: string) {
  const page = await requirePage(db, user, id);
  const inst = await createInstanceService(db, env, { id: user.id, role: user.role }, { agentId: page.agentId, mode: "resume_or_create" });
  const updated = await repo.updatePage(db, id, { published: true, instanceId: inst.id });
  return { published: true, instanceId: inst.id, ...(updated ? { page: updated } : {}) };
}

/** Stop = take the page offline, keep the attachment + config (opposite of publish). */
export async function unpublishPageService(db: ApiDb, _env: Env, user: AuthUser, id: string) {
  await requirePage(db, user, id);
  const updated = await repo.updatePage(db, id, { published: false });
  return { published: false, ...(updated ? { page: updated } : {}) };
}

/** Public page config for the chat surface (web page + widget). Draft pages are readable so the builder can preview. */
export async function getPublicPageService(db: ApiDb, id: string) {
  const page = await repo.getPage(db, id);
  if (!page) throw new HttpError(404, "Page not found");
  const config = (page.config ?? {}) as Record<string, unknown>;
  return {
    id: page.id,
    published: page.published,
    visibility: page.visibility,
    name: typeof config.name === "string" ? config.name : undefined,
    greeting: typeof config.greeting === "string" ? config.greeting : undefined,
    suggestedPrompts: Array.isArray(config.suggestedPrompts) ? (config.suggestedPrompts as string[]) : [],
    config,
  };
}

/**
 * Mint a guest chat session for a public live page. Permits minting only when the page
 * is published (attach ≠ live); per-visitor deploy instances are `flow-<agentId>-<guestId>`.
 */
export async function mintSessionService(db: ApiDb, env: Env, pageId: string) {
  const page = await repo.getPage(db, pageId);
  if (!page) throw new HttpError(404, "Page not found");
  if (!page.published) throw new HttpError(403, "This chat is not live yet");
  if (page.visibility !== "public") throw new HttpError(403, "This chat is private");

  const guestId = crypto.randomUUID();
  const inst = await createInstanceService(
    db,
    env,
    { id: page.ownerId, role: "user" },
    { agentId: page.agentId, sessionId: guestId, mode: "resume_or_create" },
  );
  return {
    sessionId: inst.id,
    chatPath: `/chat/${encodeURIComponent(inst.id)}`,
    config: page.config ?? {},
  };
}

/**
 * Open a new conversation thread for a visitor (Claude-style). Each conversation
 * provisions its own deploy instance `flow-<agentId>-<conversationId>` lazily at
 * creation; the `ChatSession` DO keyed on that id carries the WS + history so
 * resumes reconnect and replay. Identity = the `flenq_visitor` cookie.
 */
export async function createConversationService(db: ApiDb, env: Env, pageId: string, visitorId: string) {
  const page = await repo.getPage(db, pageId);
  if (!page) throw new HttpError(404, "Page not found");
  if (!page.published) throw new HttpError(403, "This chat is not live yet");
  if (page.visibility !== "public") throw new HttpError(403, "This chat is private");

  const conversationId = crypto.randomUUID();
  const inst = await createInstanceService(
    db,
    env,
    { id: page.ownerId, role: "user" },
    { agentId: page.agentId, sessionId: conversationId, mode: "resume_or_create" },
  );
  const conversation = await repo.createConversation(db, pageId, visitorId, conversationId);
  return {
    conversation: {
      id: conversation?.id ?? conversationId,
      title: conversation?.title ?? null,
      createdAt: conversation?.createdAt ?? new Date().toISOString(),
      updatedAt: conversation?.updatedAt ?? new Date().toISOString(),
      sessionId: inst.id,
    },
    sessionId: inst.id,
  };
}

/**
 * Spec §4.3 deterministic title: the conversation's FIRST user message, flattened
 * to one line and capped (sidebars should stay terse). This is the reliable
 * fallback to the AI-headline variant (Workers AI, ≤ 6 words) — swapping the body
 * of this function is the only change an AI-title upgrade needs.
 */
export function deriveConversationTitle(history: Array<{ role?: string; text?: unknown }>): string | null {
  const first = history.find((m) => m.role === "user" && typeof m.text === "string" && m.text.trim().length > 0);
  if (!first) return null;
  const title = String(first.text).replace(/\s+/g, " ").trim();
  if (!title) return null;
  return title.length > 60 ? `${title.slice(0, 60)}…` : title;
}

/**
 * The visitor's thread list for a live public page, newest activity first.
 * Spec §4.3 best-effort title fill: threads still showing "New chat" get their
 * title derived from the ChatSession DO transcript (`/chat/<id>/history`), then
 * persisted so the *next* list is a pure DB read. Bounded, parallel, and never
 * blocks the reply or the list — any failure leaves the row's title null and the
 * sidebar falls back to "New chat".
 */
export async function listConversationsService(db: ApiDb, env: Env, pageId: string, visitorId: string) {
  const page = await repo.getPage(db, pageId);
  if (!page) throw new HttpError(404, "Page not found");
  if (!page.published) throw new HttpError(403, "This chat is not live yet");
  if (page.visibility !== "public") throw new HttpError(403, "This chat is private");
  const rows = await repo.listConversations(db, pageId, visitorId);
  const titles = await fillConversationTitles(db, env, page, rows);
  return rows.map((r) => ({
    id: r.id,
    title: titles.get(r.id) ?? r.title,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    sessionId: deployInstanceId(page.agentId, r.id),
  }));
}

async function fillConversationTitles(
  db: ApiDb,
  env: Env,
  page: { agentId: string },
  rows: Array<{ id: string; title: string | null }>,
): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  const untitled = rows.filter((r) => r.title === null).slice(0, 8);
  if (untitled.length === 0) return titles;
  const results = await Promise.allSettled(
    untitled.map(async (r) => {
      const deployId = deployInstanceId(page.agentId, r.id);
      const req = new Request(`http://engine/chat/${encodeURIComponent(deployId)}/history`) as unknown as never;
      const res = (await env.ENGINE.fetch(req as never)) as Response;
      if (!res.ok) return null;
      const history = (await res.json().catch(() => null)) as Array<{ role?: string; text?: unknown }> | null;
      // Spec §4.3: AI headline first, deterministic first-message fallback.
      const title = (await aiConversationTitle(env, history ?? [])) ?? deriveConversationTitle(history ?? []);
      if (!title) return null;
      await repo.updateConversationTitle(db, r.id, title);
      return title;
    }),
  );
  results.forEach((res, i) => {
    if (res.status === "fulfilled" && res.value) {
      const row = untitled[i];
      if (row) titles.set(row.id, res.value);
    }
  });
  return titles;
}

/** Best-effort AI headline via the engine's token-gated `POST /internal/chat-title`. */
async function aiConversationTitle(env: Env, history: Array<{ role?: string; text?: unknown }>): Promise<string | null> {
  const firstExchange = history.filter((m) => m.role === "user" || m.role === "assistant").slice(0, 6);
  if (firstExchange.length === 0) return null;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (env.INTERNAL_TOKEN) headers["x-flenq-internal-token"] = env.INTERNAL_TOKEN;
  const req = new Request("http://engine/internal/chat-title", {
    method: "POST",
    headers,
    body: JSON.stringify({ history: firstExchange }),
  }) as unknown as never;
  try {
    const res = (await env.ENGINE.fetch(req as never)) as Response;
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as { title?: string | null } | null;
    return data?.title ?? null;
  } catch {
    return null;
  }
}