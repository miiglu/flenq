import { eq } from "drizzle-orm";
import { agents } from "../../db/schema";
import type { ApiDb } from "../../db/client";
import * as repo from "./template.repo";
import { HttpError } from "../../lib/errors";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

export async function createTemplateService(
  db: ApiDb,
  user: AuthUser,
  input: { agentId: string; niche: string; version: string; priceMonthly: number },
) {
  // niche FCFS: only one live per niche
  const existing = await repo.findLiveByNiche(db, input.niche);
  if (existing) throw new HttpError(409, `Niche "${input.niche}" already has a live template`);

  // verify agent ownership unless admin
  const agentRows = await db.select().from(agents).where(eq(agents.id, input.agentId)).limit(1);
  const agent = agentRows[0];
  if (!agent) throw new HttpError(404, "Agent not found");
  const isOwner = agent.ownerId === user.id;
  if (!isOwner && !hasPermission(user.role, "templates:read:all")) throw new HttpError(403, "Not owner of agent");

  return repo.createTemplate(db, {
    id: crypto.randomUUID(),
    agentId: input.agentId,
    developerId: user.id,
    niche: input.niche,
    version: input.version,
    priceMonthly: input.priceMonthly, // integer minor units — never float
    status: "pending",
  });
}

export async function listTemplatesService(db: ApiDb) {
  return repo.listTemplates(db);
}

export async function approveTemplateService(db: ApiDb, user: AuthUser, id: string, status: "live" | "suspended" | "draft") {
  if (!hasPermission(user.role, "templates:approve")) throw new HttpError(403, "Requires templates:approve");
  const tpl = await repo.getTemplate(db, id);
  if (!tpl) throw new HttpError(404, "Template not found");
  if (status === "live") {
    const live = await repo.findLiveByNiche(db, tpl.niche);
    if (live && live.id !== id) throw new HttpError(409, `Niche "${tpl.niche}" already live`);
  }
  return repo.updateTemplateStatus(db, id, status);
}
