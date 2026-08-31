/**
 * Deterministic Workflow instance ids for the deploy path.
 *
 * Cloudflare Workflow instance ids allow only `[a-zA-Z0-9_-]` and are length-
 * capped, so we derive a collision-safe, human-readable id from the agent id
 * (and optional chat session id) instead of embedding raw ids/colons:
 *
 *  - per flow (webhook/cron/poll/data_change): `flow-<agentId>`
 *  - per chat session:                          `flow-<agentId>-<sessionId>`
 *
 * The same derivation must be used everywhere an instance is addressed
 * (API create/resume + control plane), so it lives in shared.
 */

const MAX_LEN = 64;
const SAFE = /[^a-zA-Z0-9_-]/g;

function safePart(input: string, cap: number): string {
  const cleaned = input.replace(SAFE, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned.slice(0, cap);
}

/** Deterministic instance id for a deployed flow (singleton per flow). */
export function flowInstanceId(agentId: string): string {
  return safePart(`flow-${agentId}`, MAX_LEN);
}

/** Deterministic instance id for a deployed chat flow (per session). */
export function sessionInstanceId(agentId: string, sessionId: string): string {
  return safePart(`flow-${agentId}-${sessionId}`, MAX_LEN);
}

/** "deploy-mode" instance id: per session when given, else per flow. */
export function deployInstanceId(agentId: string, sessionId?: string | null): string {
  return sessionId ? sessionInstanceId(agentId, sessionId) : flowInstanceId(agentId);
}