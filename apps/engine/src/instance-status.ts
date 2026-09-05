import type { Env } from "./env";

/**
 * Workflow states that can never resume — a trigger that fires at such an
 * instance only produces a wasted (dropped) event, so the owning scheduler/poll
 * DO should dispose itself instead of re-arming forever.
 */
const TERMINAL_STATUSES = new Set(["complete", "terminated", "errored"]);

/** True if the target instance can never be resumed (or no longer exists). */
export async function instanceIsTerminal(env: Env, instanceId: string): Promise<boolean> {
  let status: { status: string } | null = null;
  try {
    const instance = await env.AGENT_WORKFLOW.get(instanceId);
    status = await instance.status();
  } catch {
    // A missing workflow instance cannot be woken — treat as terminal.
    return true;
  }
  return status === null || TERMINAL_STATUSES.has(status.status);
}