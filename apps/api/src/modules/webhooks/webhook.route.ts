import { Hono } from "hono";
import { CHANGE_TYPES, createLogger } from "@flenq/shared";
import type { Env } from "../../env";
import { createApiDb } from "../../db/client";
import { getRouteByPath } from "./webhook.repo";

const log = createLogger({ service: "api" });

/**
 * Public webhook ingestion (docs/events-and-wait-v1.md §7). The webhook trigger
 * (`trigger_http_webhook`) and the data_change "Webhook" watch surface here:
 * `POST /webhooks/{path}` maps a public request to the parked Workflow instance
 * registered at instance-create time and forwards it to the engine's `/events`
 * inlet as an InboundEvent (webhook | data_change).
 *
 * Deliberately unauthenticated — webhook requests come from external systems
 * with no user headers. A route only exists if an authenticated install created
 * it; unknown paths 404.
 */
export const webhookRoute = new Hono<{ Bindings: Env }>();

const SAFE_HEADERS = ["host", "content-type", "user-agent", "x-flenq-signature"];

/** Event kinds a webhook push may declare (not "any" — that's a filter value). */
const WATCH_KINDS: string[] = CHANGE_TYPES.filter((k) => k !== "any");

function pickHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of SAFE_HEADERS) {
    const value = headers.get(name);
    if (value) out[name] = value;
  }
  return out;
}

webhookRoute.post("/:path", async (c) => {
  const path = decodeURIComponent(c.req.param("path"));
  const db = createApiDb(c.env.DB);
  const route = await getRouteByPath(db, path);
  if (!route) {
    log.info("webhook.miss", "no route for path", { path });
    return c.json({ error: "Not found" }, 404);
  }
  const wlog = log
    .child({ path, instanceId: route.instanceId, eventType: route.eventType })
    .withTrace(`${route.instanceId}:${path}`);

  const contentType = c.req.header("content-type") ?? "";
  const raw = await c.req.text();

  const params = new URL(c.req.url).searchParams;
  const query: Record<string, string> = {};
  params.forEach((value, key) => {
    query[key] = value;
  });

  const payload: Record<string, unknown> = {
    method: c.req.method,
    path: `/${path}`,
    query,
    headers: pickHeaders(c.req.raw.headers),
  };
  if (raw) {
    if (contentType.includes("application/json")) {
      try {
        payload.body = JSON.parse(raw);
      } catch {
        payload.body = raw; // keep raw text on malformed JSON
      }
    } else {
      payload.body = raw;
    }
  }

  // data_change routes normalize the posted payload into the data_change shape
  // ({table, connection, kind, count, row, rows}) the trigger block outputs —
  // same shape Platform and Poll emit. A specific "Row change" filter on the
  // trigger block is enforced at the engine park gate, so pushes missing/odd
  // kinds simply won't wake that flow.
  if (route.eventType === "data_change") {
    const body = payload.body as Record<string, unknown> | undefined;
    const kind = typeof body?.kind === "string" && WATCH_KINDS.includes(body.kind) ? body.kind : "any";
    const rows = Array.isArray(body?.rows)
      ? (body.rows as unknown[])
      : body?.row && typeof body?.row === "object"
        ? [body.row]
        : [];
    const row = rows[0] ?? null;
    payload.table = route.tableName ?? payload.table ?? undefined;
    payload.connection = "webhook";
    payload.kind = kind;
    payload.count = rows.length;
    payload.row = row;
    payload.rows = rows;
  }

  const event = {
    event_id: crypto.randomUUID(),
    instance_id: route.instanceId,
    type: route.eventType,
    channel: "webhook",
    payload,
    timestamp: new Date().toISOString(),
  };

  const res = await c.env.ENGINE.fetch("https://engine/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    wlog.warn("webhook.forward.failed", undefined, { eventId: event.event_id, status: res.status, body: text });
    return c.json({ error: `engine: ${res.status} ${text}` }, 502);
  }
  wlog.info("webhook.received", undefined, { eventId: event.event_id, method: c.req.method });
  return c.json({ ok: true, event_id: event.event_id, instance_id: route.instanceId }, 202);
});