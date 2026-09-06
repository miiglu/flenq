import { Hono } from "hono";
import type { Env } from "../../env";
import { canAccessChat } from "./chat.route";

type Variables = { user?: import("../../middleware/auth").AuthUser };

export const mediaRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

// `POST /media/upload` — proxies user attachments (product photos, voice notes,
// videos) to the engine's storage route verbatim (multipart or raw body), so the
// allowlist + per-kind caps + R2 write all live on the engine side. Web chat is
// public; real instances are owner/read-own gated, same as /chat.
mediaRoute.post("/upload", async (c) => {
  const raw = c.req.raw as Request;
  const url = new URL(raw.url);

  let session = url.searchParams.get("session") ?? "";
  if (!session) {
    try {
      const form = await c.req.formData();
      const s = form.get("session");
      if (typeof s === "string" && s) session = s;
    } catch {
      // raw-body uploads carry the session via query
    }
  }
  const access = await canAccessChat(c as never, session);
  if (!access.ok) return c.json({ error: access.error }, (access.status as never) ?? 403);

  const engineUrl = new URL("https://engine/media/upload");
  if (session) engineUrl.searchParams.set("session", session);
  const instance = url.searchParams.get("instance");
  if (instance) engineUrl.searchParams.set("instance", instance);

  const headers = new Headers(raw.headers as unknown as HeadersInit);
  if (c.env.INTERNAL_TOKEN) headers.set("x-flenq-internal-token", c.env.INTERNAL_TOKEN);
  const init: RequestInit & { duplex?: string } = {
    method: raw.method,
    headers: headers as unknown as Headers,
    // @ts-ignore - CF Workers duplex for streaming bodies
    duplex: raw.body ? "half" : undefined,
    body: raw.body as unknown as BodyInit | null,
  };
  try {
    const res = await (c.env.ENGINE.fetch as unknown as (r: Request) => Promise<Response>)(new Request(engineUrl, init) as unknown as never);
    return res as unknown as Response;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return c.json({ error: `Media proxy failed: ${msg}` }, 502);
  }
});