/**
 * Trigger ↔ instance wiring (docs/events-and-wait-v1.md §7). Called by
 * `POST /instances` after the Workflow instance exists: scans the flow graph
 * with `@flenq/shared`'s `collectTriggerWiring` and provisions the engine-owned
 * trigger machinery:
 *
 *  - `trigger_data_change` + poll   → per-trigger `PollTrigger` Durable Object
 *    (watermark + alarm). Addressed `idFromName(triggerKey)`, keyed by
 *    `instanceId:nodeId` so it is stable across re-provisions.
 *  - `trigger_data_change` + platform → a data watch on the owner's `DataStore`
 *    DO: its writes to the watched table fire `data_change` events.
 *  - `trigger_scheduler` → per-trigger `SchedulerTrigger` Durable Object
 *    (cron + fireAt, alarm-driven). Addressed `idFromName(triggerKey)`.
 *  - webhook modes are registered by the API's public webhook surface (same
 *    scan helper), which forwards requests here via `POST /events`.
 *
 * Provisioning failures propagate so the API reports the failed install.
 */
import { FlowGraph, collectTriggerWiring, type TriggerWiringContext } from "@flenq/shared";
import type { Env } from "./env";
import { type PollConfig } from "./poll/poll-core";

export async function provisionTriggers(
  graph: unknown,
  env: Env,
  ctx: TriggerWiringContext,
  opts?: { instanceMode?: "test" | "deploy" },
): Promise<void> {
  const parsed = FlowGraph.safeParse(graph);
  if (!parsed.success) return;

  const wiring = collectTriggerWiring(parsed.data, ctx);

  for (const poll of wiring.polls) {
    if (!env.POLL_TRIGGER) continue;
    const config: PollConfig = {
      id: poll.triggerKey,
      ownerId: poll.ownerId,
      connection: poll.connection,
      table: poll.table,
      watermark: poll.watermark,
      intervalSeconds: poll.intervalSeconds,
      instanceId: poll.instanceId,
      changeType: poll.changeType,
    };
    await env.POLL_TRIGGER.get(env.POLL_TRIGGER.idFromName(poll.triggerKey)).provision(config);
  }

  for (const watch of wiring.platformWatches) {
    if (!env.DATA_STORE) continue;
    const stub = env.DATA_STORE.get(env.DATA_STORE.idFromName(watch.ownerId));
    await stub.addWatch({
      tableName: watch.table,
      instanceId: watch.instanceId,
      changeType: watch.changeType,
    });
  }

  for (const schedule of wiring.schedules) {
    if (!env.SCHEDULER_TRIGGER) continue;
    await env.SCHEDULER_TRIGGER.get(env.SCHEDULER_TRIGGER.idFromName(schedule.triggerKey)).provision({
      ...schedule,
      instanceMode: opts?.instanceMode ?? "deploy",
    });
  }
}