import type { ApiDb } from "../../db/client";
import * as repo from "./journal.repo";
import { HttpError } from "../../lib/errors";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";
import type { Env } from "../../env";

export interface JournalRow {
  id: number;
  instanceId: string;
  nodeId: string;
  success: number;
  error: string | null;
  outputJson: string;
  createdAt: string;
}

/**
 * The engine owns the `journals` table (its D1 is a different database from the
 * API's), so the API proxies the read over its `ENGINE` service binding using
 * the shared internal token — the same bridge pattern as `/internal/*`.
 */
export async function listJournalsService(
  db: ApiDb,
  env: Env,
  user: AuthUser,
  instanceId: string,
  limit: number,
  offset: number,
): Promise<JournalRow[]> {
  const ownerId = await repo.getInstanceOwner(db, instanceId);
  if (!ownerId) throw new HttpError(404, "Instance not found");
  const isOwner = ownerId === user.id;
  const canAll = hasPermission(user.role, "journals:read:all");
  const canOwn = hasPermission(user.role, "journals:read:own") && isOwner;
  if (!canAll && !canOwn) throw new HttpError(403, "Forbidden");

  if (!env.ENGINE) {
    // Local dev against a shared D1 — fall back to the direct read.
    return repo.listJournals(db, instanceId, limit, offset) as Promise<JournalRow[]>;
  }
  const headers: Record<string, string> = {};
  if (env.INTERNAL_TOKEN) headers["x-flenq-internal-token"] = env.INTERNAL_TOKEN;
  const url = `https://engine/internal/journals?instance_id=${encodeURIComponent(instanceId)}&limit=${limit + offset}`;
  const res = await env.ENGINE.fetch(url, { headers });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new HttpError(502, `Engine journal read failed: ${res.status} ${text}`);
  }
  const rows = (await res.json()) as JournalRow[];
  return rows.slice(offset, offset + limit);
}
