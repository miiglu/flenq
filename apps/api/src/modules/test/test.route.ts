import { Hono } from "hono";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";

type Variables = { user?: AuthUser };

export const testRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

testRoute.post("/test-node", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "Unauthorized" }, 401);
  const body = await c.req.json().catch(() => ({}));
  if (!body.type) return c.json({ error: "type required" }, 400);
  const res = await c.env.ENGINE.fetch("https://engine/test-node", {
    method: "POST",
    headers: { "content-type": "application/json", "x-owner-id": user.id },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return new Response(text, { status: res.status, headers: { "content-type": "application/json" } });
});
