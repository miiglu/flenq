import type { ApiDb } from "../../db/client";
import * as repo from "./record.repo";
import type { AuthUser } from "../../middleware/auth";

export async function createRecordService(db: ApiDb, user: AuthUser, input: { kind: string; instanceId?: string | null; sessionId?: string | null; payload?: unknown }) {
  return repo.createRecord(db, {
    id: crypto.randomUUID(),
    ownerId: user.id,
    kind: input.kind,
    instanceId: input.instanceId ?? null,
    sessionId: input.sessionId ?? null,
    payload: input.payload as never,
  });
}

export async function listRecordsService(db: ApiDb, user: AuthUser, kind?: string) {
  return repo.listRecords(db, user.id, kind);
}
