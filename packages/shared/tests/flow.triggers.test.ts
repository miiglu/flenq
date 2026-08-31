import { describe, it, expect } from "vitest";
import { collectTriggerWiring, stripPath } from "../src/flow/triggers";
import type { FlowGraph, FlowNode } from "../src/flow/graph";

const ctx = { instanceId: "inst-1", agentId: "agent-1", ownerId: "owner-1" };

function node(over: Partial<FlowNode>): FlowNode {
  return { id: "n1", type: "passthrough", position: { x: 0, y: 0 }, config: {}, ...over };
}

const graph = (nodes: FlowNode[]): FlowGraph => ({ nodes, edges: [] });

describe("trigger scan (de-duplicated wiring source)", () => {
  it("data_change poll → poll config with defaults (60s, any, watermark id)", () => {
    const g = graph([
      node({
        id: "w",
        type: "trigger_data_change",
        config: { connection: "pg", table: "users", watchMode: "poll" },
      }),
    ]);
    const wiring = collectTriggerWiring(g, ctx);
    expect(wiring.polls).toHaveLength(1);
    expect(wiring.polls[0]).toMatchObject({
      triggerKey: "inst-1:w",
      connection: "pg",
      table: "users",
      intervalSeconds: 60,
      changeType: "any",
      instanceId: "inst-1",
      ownerId: "owner-1",
    });
    expect(wiring.platformWatches).toHaveLength(0);
    expect(wiring.webhooks).toHaveLength(0);
  });

  it("poll honors changeType, interval floor, watermark override", () => {
    const g = graph([
      node({
        id: "w",
        type: "trigger_data_change",
        config: { connection: "mysql", table: "orders", watchMode: "poll", changeType: "update", pollInterval: 5, watermark: "updated_at" },
      }),
    ]);
    const [poll] = collectTriggerWiring(g, ctx).polls;
    expect(poll.intervalSeconds).toBe(60); // 5 < 10 floor
    expect(poll.changeType).toBe("update");
    expect(poll.watermark).toBe("updated_at");
  });

  it("poll with connection 'platform' is invalid → skipped", () => {
    const g = graph([
      node({ id: "w", type: "trigger_data_change", config: { connection: "platform", table: "users", watchMode: "poll" } }),
    ]);
    expect(collectTriggerWiring(g, ctx).polls).toHaveLength(0);
  });

  it("data_change platform (default mode + managed) → platform watch", () => {
    const g = graph([
      node({ id: "w", type: "trigger_data_change", config: { table: "users", changeType: "delete" } }),
      node({ id: "w2", type: "trigger_data_change", config: { connection: "platform", table: "orders", watchMode: "platform" } }),
    ]);
    const wiring = collectTriggerWiring(g, ctx);
    expect(wiring.platformWatches).toHaveLength(2);
    expect(wiring.platformWatches[0]).toMatchObject({ ownerId: "owner-1", table: "users", instanceId: "inst-1", changeType: "delete" });
    expect(wiring.platformWatches[1].table).toBe("orders");
  });

  it("data_change webhook → webhook route (deterministic path when none set)", () => {
    const g = graph([
      node({ id: "w", type: "trigger_data_change", config: { connection: "supabase", table: "payments", watchMode: "webhook", path: "/payments" } }),
    ]);
    const wiring = collectTriggerWiring(g, ctx);
    expect(wiring.webhooks).toHaveLength(1);
    expect(wiring.webhooks[0]).toMatchObject({
      path: "payments",
      eventType: "data_change",
      table: "payments",
      instanceId: "inst-1",
      agentId: "agent-1",
      ownerId: "owner-1",
    });
  });

  it("data_change webhook without path falls back to instanceId-nodeId", () => {
    const g = graph([
      node({ id: "w", type: "trigger_data_change", config: { table: "payments", watchMode: "webhook" } }),
    ]);
    expect(collectTriggerWiring(g, ctx).webhooks[0].path).toBe("inst-1-w");
  });

  it("trigger_http_webhook → webhook route; empty path skipped", () => {
    const g = graph([
      node({ id: "h", type: "trigger_http_webhook", config: { path: "/hook" } }),
      node({ id: "h2", type: "trigger_http_webhook", config: { path: "" } }),
    ]);
    const wiring = collectTriggerWiring(g, ctx);
    expect(wiring.webhooks).toHaveLength(1);
    expect(wiring.webhooks[0]).toMatchObject({ path: "hook", eventType: "webhook", instanceId: "inst-1" });
  });

  it("trigger_scheduler cron → scheduler config with defaults", () => {
    const g = graph([
      node({ id: "s", type: "trigger_scheduler", config: { mode: "cron", cron: "0 9 * * *" } }),
    ]);
    const [schedule] = collectTriggerWiring(g, ctx).schedules;
    expect(schedule).toMatchObject({
      triggerKey: "inst-1:s",
      instanceId: "inst-1",
      agentId: "agent-1",
      ownerId: "owner-1",
      mode: "cron",
      cron: "0 9 * * *",
    });
    expect(schedule.timezone).toBeUndefined();
  });

  it("trigger_scheduler fireAt + timezone → one-shot config", () => {
    const g = graph([
      node({ id: "s", type: "trigger_scheduler", config: { mode: "fireAt", fireAt: 1778_000_000_000, timezone: "America/New_York" } }),
    ]);
    const [schedule] = collectTriggerWiring(g, ctx).schedules;
    expect(schedule.mode).toBe("fireAt");
    expect(schedule.fireAt).toBe(1778_000_000_000);
    expect(schedule.timezone).toBe("America/New_York");
  });

  it("trigger_scheduler with missing cron/fireAt is skipped", () => {
    const g = graph([
      node({ id: "s", type: "trigger_scheduler", config: {} }),
      node({ id: "s2", type: "trigger_scheduler", config: { mode: "fireAt" } }),
    ]);
    expect(collectTriggerWiring(g, ctx).schedules).toHaveLength(0);
  });

  it("data_change with no table and non-trigger nodes are ignored", () => {
    const g = graph([
      node({ id: "x", type: "trigger_data_change", config: {} }),
      node({ id: "y", type: "chat_input", config: {} }),
      node({ id: "z", type: "wait_for_inbound", config: {} }),
    ]);
    const wiring = collectTriggerWiring(g, ctx);
    expect(wiring.polls).toHaveLength(0);
    expect(wiring.platformWatches).toHaveLength(0);
    expect(wiring.webhooks).toHaveLength(0);
    expect(wiring.schedules).toHaveLength(0);
  });
});

describe("stripPath", () => {
  it("normalizes leading/trailing slashes", () => {
    expect(stripPath("/hook")).toBe("hook");
    expect(stripPath("//hook//")).toBe("hook");
    expect(stripPath("hooks/abc")).toBe("hooks/abc");
    expect(stripPath("")).toBeUndefined();
    expect(stripPath(null)).toBeUndefined();
  });
});