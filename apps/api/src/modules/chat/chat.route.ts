import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { createApiDb } from "../../db/client";
import { instances } from "../../db/schema";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser };

export const chatRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

// Web chat is public (widget/embed + editor preview). For preview-* sessions there is no
// instance row yet, so we allow unauthenticated. For real instances we still allow
// the owner or any authenticated user with read:own to open chat — but we don't block
// unauthenticated preview traffic (the engine's ChatSession DO itself is not auth-gated).
export async function canAccessChat(c: { env: Env; get: (k: string) => unknown; req: { param: (k: string) => string | undefined } }, sessionId: string): Promise<{ ok: boolean; error?: string; status?: number }> {
  if (!sessionId) return { ok: false, error: "sessionId required", status: 400 };
  // preview-* and ad-hoc sessions are always allowed (editor, embed, local dev)
  if (sessionId.startsWith("preview-") || sessionId.startsWith("tmp-")) return { ok: true };
  const user = c.get("user") as AuthUser | undefined;
  if (!user) return { ok: true }; // public web-chat — engine enqueues via INBOUND_QUEUE, no secret
  const db = createApiDb(c.env.DB);
  const row = await db.select({ ownerId: instances.ownerId }).from(instances).where(eq(instances.id, sessionId)).limit(1);
  const ownerId = row[0]?.ownerId ?? null;
  if (!ownerId) return { ok: true };
  const isOwner = ownerId === user.id;
  const canAll = hasPermission(user.role, "journals:read:all");
  const canOwn = hasPermission(user.role, "journals:read:own") && isOwner;
  if (!canAll && !canOwn) return { ok: false, error: "Forbidden", status: 403 };
  return { ok: true };
}

async function proxyToEngine(c: { env: Env; req: { raw: Request; header: (n: string) => string | undefined; param: (n: string) => string | undefined } }, sessionId: string): Promise<Response> {
  const raw = c.req.raw as unknown as Request;
  const url = new URL(raw.url);
  if (!url.searchParams.has("session")) url.searchParams.set("session", sessionId);
  const engineUrl = `https://engine/chat/${encodeURIComponent(sessionId)}${url.search}`;
  const headers = new Headers(raw.headers as unknown as HeadersInit);
  if (c.env.INTERNAL_TOKEN) headers.set("x-flenq-internal-token", c.env.INTERNAL_TOKEN);
  const init: RequestInit & { duplex?: string } = {
    method: raw.method,
    headers: headers as unknown as Headers,
    // @ts-ignore - CF Workers duplex for streaming bodies
    duplex: raw.body ? "half" : undefined,
    body: raw.body as unknown as BodyInit | null,
  };
  const req = new Request(engineUrl, init);
  const res = await (c.env.ENGINE.fetch as unknown as (r: Request) => Promise<Response>)(req as unknown as never);
  return res as unknown as Response;
}

async function handleChat(c: never, sessionId: string) {
  if (!sessionId) return (c as unknown as { json: (o: unknown, s: number) => Response }).json({ error: "sessionId required" }, 400);
  const access = await canAccessChat(c as never, sessionId);
  if (!access.ok) return (c as unknown as { json: (o: unknown, s: number) => Response }).json({ error: access.error }, access.status as never);
  try {
    console.log(`[chat] proxy ${(c as unknown as { req: { method: string } }).req.method} /chat/${sessionId} -> engine`, { hasUpgrade: !!(c as unknown as { req: { header: (n: string) => string | undefined } }).req.header("upgrade") });
    const res = await proxyToEngine(c as never, sessionId);
    console.log(`[chat] proxy response ${res.status} for ${sessionId}`);
    return res;
  } catch (e) {
    console.error(`[chat] proxy failed for ${sessionId}`, e);
    const msg = e instanceof Error ? e.message : String(e);
    return (c as unknown as { json: (o: unknown, s: number) => Response }).json({ error: `Chat proxy failed: ${msg}` }, 502);
  }
}
chatRoute.get("/:sessionId", async (c) => handleChat(c as never, c.req.param("sessionId") ?? ""));
chatRoute.post("/:sessionId", async (c) => handleChat(c as never, c.req.param("sessionId") ?? ""));
chatRoute.all("/:sessionId", async (c) => handleChat(c as never, c.req.param("sessionId") ?? ""));
