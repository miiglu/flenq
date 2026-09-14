import { Hono } from "hono";
import type { Env } from "../../env";
import { getUser } from "../../middleware/auth";
import { createApiDb } from "../../db/client";
import {
  createConversationService,
  getPublicPageService,
  listConversationsService,
  listPagesService,
  mintSessionService,
  publishPageService,
  unpublishPageService,
  upsertPageService,
  type ChatPageVisibility,
} from "./page.service";

type Variables = { user?: import("../../middleware/auth").AuthUser };

const VISITOR_COOKIE = "flenq_visitor";

/**
 * Anonymous page-visitor identity: a long-lived HttpOnly cookie (1y, SameSite=Lax,
 * Secure on https). Issued on the first request to a chat surface; the id is used to
 * list/resume that browser's conversations. No signup, no localStorage.
 */
function readVisitor(c: { req: { header: (k: string) => string | undefined } }): string | null {
  const raw = c.req.header("cookie") ?? "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === VISITOR_COOKIE) return part.slice(i + 1).trim() || null;
  }
  return null;
}

function createVisitorId(): string {
  return crypto.randomUUID();
}

function ensureVisitor(c: { req: { header: (k: string) => string | undefined; url: string }; header: (name: string, value: string) => void }): string {
  const existing = readVisitor(c);
  if (existing) return existing;
  const id = createVisitorId();
  const secure = c.req.url.startsWith("https://");
  c.header("Set-Cookie", `${VISITOR_COOKIE}=${id}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}; HttpOnly`);
  return id;
}

/**
 * Builder + public chat-page routes. Mounted at `/chat` BEFORE the chat proxy
 * route so path segments like `pages/:pageId` win over the `/:sessionId` catch-all.
 * Public (no auth): GET `/pages/:pageId`, POST `/pages/:pageId/sessions`.
 * Builder (auth): POST/PUT `/pages`, `/pages/:pageId`, POST `…/publish`, `…/unpublish`.
 */
export const chatPagesRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

async function upsert(c: { env: Env; req: { param: (k: string) => string | undefined; json: () => Promise<unknown> } }, id: string, created: boolean) {
  const user = getUser(c as never);
  if (!user) return (c as unknown as { json: (o: unknown, s: number) => Response }).json({ error: "Unauthorized" }, 401);
  const body = (await c.req.json().catch(() => ({}))) as {
    agentId?: string;
    config?: Record<string, unknown>;
    visibility?: ChatPageVisibility;
    domain?: string | null;
  };
  if (!id || !body.agentId) return (c as unknown as { json: (o: unknown, s: number) => Response }).json({ error: "id and agentId required" }, 400);
  const result = await upsertPageService(createApiDb(c.env.DB), user, {
    id,
    agentId: body.agentId,
    config: body.config,
    visibility: body.visibility,
    domain: body.domain,
  });
  return (c as unknown as { json: (o: unknown, s: number) => Response }).json(result, created ? 201 : 200);
}

chatPagesRoute.post("/pages", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { id?: string };
  return upsert(c, body.id ?? "", true);
});

chatPagesRoute.get("/pages", async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: "Unauthorized" }, 401);
  const result = await listPagesService(createApiDb(c.env.DB), user);
  return c.json(result, 200);
});

chatPagesRoute.put("/pages/:pageId", async (c) => upsert(c, c.req.param("pageId") ?? "", false));

chatPagesRoute.post("/pages/:pageId/publish", async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: "Unauthorized" }, 401);
  const result = await publishPageService(createApiDb(c.env.DB), c.env, user, c.req.param("pageId") ?? "");
  return c.json(result, 200);
});

chatPagesRoute.post("/pages/:pageId/unpublish", async (c) => {
  const user = getUser(c);
  if (!user) return c.json({ error: "Unauthorized" }, 401);
  const result = await unpublishPageService(createApiDb(c.env.DB), c.env, user, c.req.param("pageId") ?? "");
  return c.json(result, 200);
});

// ── Public: page config (readable even as a draft, so the builder can preview) ──
chatPagesRoute.get("/pages/:pageId", async (c) => {
  const result = await getPublicPageService(createApiDb(c.env.DB), c.req.param("pageId") ?? "");
  return c.json(result, 200);
});

// ── Public: mint a guest session on a live (published) page ──
chatPagesRoute.post("/pages/:pageId/sessions", async (c) => {
  const result = await mintSessionService(createApiDb(c.env.DB), c.env, c.req.param("pageId") ?? "");
  return c.json(result, 201);
});

// ── Public: conversations (Claude-style threads), cookie-gated ──
// POST → open a new thread + provision its deploy instance; GET → the visitor's
// thread list for the sidebar. Both require a live public page (attach ≠ live).
chatPagesRoute.get("/pages/:pageId/conversations", async (c) => {
  const visitorId = ensureVisitor(c);
  const result = await listConversationsService(createApiDb(c.env.DB), c.env, c.req.param("pageId") ?? "", visitorId);
  return c.json(result, 200);
});

chatPagesRoute.post("/pages/:pageId/conversations", async (c) => {
  const visitorId = ensureVisitor(c);
  const result = await createConversationService(createApiDb(c.env.DB), c.env, c.req.param("pageId") ?? "", visitorId);
  return c.json(result, 201);
});