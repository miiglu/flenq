import { describe, expect, it } from "vitest";
import {
  eventPassesDataChangeGate,
  eventPassesListenGate,
  inboundEventMatches,
  rowMatchesFilter,
  waitListenHold,
  waitListenNodes,
  type InboundEventView,
  type WaitListenConfig,
} from "../src/flow/listen";

const chatEvent: InboundEventView = {
  event_id: "ev-1",
  type: "message",
  channel: "telegram",
  message: { text: "hello", session_id: "tg:123" },
  payload: undefined,
  timestamp: "t",
};

const webhookEvent: InboundEventView = {
  event_id: "ev-2",
  type: "webhook",
  channel: undefined,
  payload: { order: { amount: 250 } },
};

describe("inboundEventMatches", () => {
  it("passes everything when no filter is configured", () => {
    expect(inboundEventMatches({}, chatEvent)).toBe(true);
    expect(inboundEventMatches({ listen: "any", channel: "any" }, webhookEvent)).toBe(true);
  });

  it("filters by event kind", () => {
    expect(inboundEventMatches({ listen: "message" }, chatEvent)).toBe(true);
    expect(inboundEventMatches({ listen: "webhook" }, chatEvent)).toBe(false);
    expect(inboundEventMatches({ listen: "webhook" }, webhookEvent)).toBe(true);
  });

  it("filters by channel", () => {
    expect(inboundEventMatches({ channel: "telegram" }, chatEvent)).toBe(true);
    expect(inboundEventMatches({ channel: "web-chat" }, chatEvent)).toBe(false);
  });

  it("evaluates value conditions against the inbound event via step bindings", () => {
    const config: WaitListenConfig = {
      conditions: {
        combo: "and",
        conditions: [
          { leftValue: "{{step.wait1.message.text}}", operator: { type: "string", operation: "equals" }, rightValue: "hello" },
        ],
      },
    };
    expect(inboundEventMatches(config, chatEvent, "wait1")).toBe(true);
    const config2: WaitListenConfig = {
      conditions: {
        combo: "and",
        conditions: [
          { leftValue: "{{step.wait1.message.text}}", operator: { type: "string", operation: "notEquals" }, rightValue: "hello" },
        ],
      },
    };
    expect(inboundEventMatches(config2, chatEvent, "wait1")).toBe(false);
  });

  it("resolves payload condition bindings", () => {
    const config: WaitListenConfig = {
      conditions: {
        combo: "and",
        conditions: [
          { leftValue: "{{step.gate.payload.order.amount}}", operator: { type: "number", operation: "gte" }, rightValue: 100 },
        ],
      },
    };
    expect(inboundEventMatches(config, webhookEvent, "gate")).toBe(true);
  });

  it("fails conditions that reference unknown node outputs (no prior-turn outputs at the gate)", () => {
    const config: WaitListenConfig = {
      conditions: {
        combo: "and",
        conditions: [
          { leftValue: "{{step.otherNode.text}}", operator: { type: "string", operation: "notEmpty" } },
        ],
      },
    };
    expect(inboundEventMatches(config, chatEvent, "gate")).toBe(false);
  });
});

describe("eventPassesListenGate", () => {
  it("opens the gate for every event when the graph has no listener blocks", () => {
    expect(eventPassesListenGate({ nodes: [{ id: "a", type: "agent" }] }, chatEvent)).toEqual({
      passes: true,
      listeners: 0,
    });
  });

  it("drops the event when no listener block matches", () => {
    const graph = {
      nodes: [
        { id: "wait1", type: "wait_for_inbound", config: { listen: "webhook" } },
      ],
    };
    expect(eventPassesListenGate(graph, chatEvent)).toEqual({ passes: false, listeners: 1 });
  });

  it("wakes the flow when any listener block matches (OR semantics)", () => {
    const graph = {
      nodes: [
        { id: "wait1", type: "wait_for_inbound", config: { listen: "message" } },
        { id: "wait2", type: "wait_for_inbound", config: { listen: "webhook" } },
      ],
    };
    expect(eventPassesListenGate(graph, webhookEvent)).toEqual({ passes: true, listeners: 2 });
  });
});

describe("eventPassesDataChangeGate (changeType filter, esp. webhook pushes)", () => {
  const dataChangeEvent = (kind?: string): InboundEventView => ({
    event_id: "ev-dc",
    type: "data_change",
    channel: "webhook",
    payload: kind ? { table: "t", kind } : { table: "t" },
  });

  it("ignores non-data-change events entirely", () => {
    const graph = { nodes: [{ id: "dc1", type: "trigger_data_change", config: { changeType: "delete" } }] };
    expect(eventPassesDataChangeGate(graph, chatEvent)).toEqual({ passes: true, triggers: 0 });
  });

  it("passes when the graph has no data_change triggers", () => {
    expect(eventPassesDataChangeGate({ nodes: [{ id: "a", type: "agent" }] }, dataChangeEvent("insert"))).toEqual({
      passes: true,
      triggers: 0,
    });
  });

  it("passes when any trigger watches 'any' change", () => {
    const graph = { nodes: [{ id: "dc1", type: "trigger_data_change", config: { changeType: "delete" } }, { id: "dc2", type: "trigger_data_change", config: { changeType: "any" } }] };
    expect(eventPassesDataChangeGate(graph, dataChangeEvent("insert"))).toEqual({ passes: true, triggers: 2 });
  });

  it("wakes a specific-filter flow only when the declared kind matches", () => {
    const graph = { nodes: [{ id: "dc1", type: "trigger_data_change", config: { changeType: "delete" } }] };
    expect(eventPassesDataChangeGate(graph, dataChangeEvent("insert"))).toEqual({ passes: false, triggers: 1 });
    expect(eventPassesDataChangeGate(graph, dataChangeEvent("delete"))).toEqual({ passes: true, triggers: 1 });
  });

  it("drops pushes that declare no kind when the filter is specific", () => {
    const graph = { nodes: [{ id: "dc1", type: "trigger_data_change", config: { changeType: "insert" } }] };
    expect(eventPassesDataChangeGate(graph, dataChangeEvent(undefined))).toEqual({ passes: false, triggers: 1 });
  });

  it("defaults a missing changeType to 'any' (open gate)", () => {
    const graph = { nodes: [{ id: "dc1", type: "trigger_data_change", config: {} }] };
    expect(eventPassesDataChangeGate(graph, dataChangeEvent(undefined))).toEqual({ passes: true, triggers: 1 });
  });
});

describe("rowMatchesFilter (Only when row matches)", () => {
  it("passes when there is no filter", () => {
    expect(rowMatchesFilter(undefined, { status: "open" })).toBe(true);
    expect(rowMatchesFilter("", { status: "open" })).toBe(true);
    expect(rowMatchesFilter("{}", { status: "open" })).toBe(true);
  });

  it("matches equality on strings", () => {
    expect(rowMatchesFilter({ status: "open" }, { status: "open" })).toBe(true);
    expect(rowMatchesFilter({ status: "open" }, { status: "closed" })).toBe(false);
  });

  it("matches numeric values regardless of JSON string form", () => {
    expect(rowMatchesFilter('{ "amount": 100 }', { amount: 100 })).toBe(true);
    expect(rowMatchesFilter('{ "amount": 100 }', { amount: "100" })).toBe(true);
    expect(rowMatchesFilter({ amount: "100" }, { amount: 100 })).toBe(true);
    expect(rowMatchesFilter('{ "amount": 100 }', { amount: 101 })).toBe(false);
  });

  it("matches booleans", () => {
    expect(rowMatchesFilter({ active: true }, { active: true })).toBe(true);
    expect(rowMatchesFilter({ active: true }, { active: false })).toBe(false);
    expect(rowMatchesFilter({ active: "true" }, { active: true })).toBe(true);
  });

  it("requires every field to match", () => {
    const row = { status: "open", amount: 100 };
    expect(rowMatchesFilter({ status: "open", amount: 100 }, row)).toBe(true);
    expect(rowMatchesFilter({ status: "open", amount: 200 }, row)).toBe(false);
  });

  it("supports dot-paths into nested rows", () => {
    expect(rowMatchesFilter({ "customer.region": "EU" }, { customer: { region: "EU" }, id: 1 })).toBe(true);
    expect(rowMatchesFilter({ "customer.region": "US" }, { customer: { region: "EU" }, id: 1 })).toBe(false);
  });

  it("fails when a filtered field is missing from the row", () => {
    expect(rowMatchesFilter({ status: "open" }, { tier: "gold" })).toBe(false);
  });

  it("does not match when a filter is declared but the event has no row", () => {
    expect(rowMatchesFilter({ status: "open" }, null)).toBe(false);
    expect(rowMatchesFilter({ status: "open" }, undefined)).toBe(false);
  });
});

describe("eventPassesDataChangeGate (row-level filter)", () => {
  const row = (kind: string) => ({
    event_id: "ev-dc",
    type: "data_change",
    channel: "webhook",
    payload: { table: "t", kind, row: { status: "open", amount: 100 }, rows: [{ status: "open", amount: 100 }] },
  });

  it("wakes only when the changed row matches the declared filter", () => {
    const graph = { nodes: [{ id: "dc1", type: "trigger_data_change", config: { changeType: "any", rowFilter: { status: "open" } } }] };
    expect(eventPassesDataChangeGate(graph, row("insert"))).toEqual({ passes: true, triggers: 1 });
    const closed = { event_id: "ev", type: "data_change", channel: "webhook", payload: { table: "t", kind: "insert", row: { status: "closed", amount: 100 } } };
    expect(eventPassesDataChangeGate(graph, closed)).toEqual({ passes: false, triggers: 1 });
  });

  it("rejects a push with no row when a row filter is declared", () => {
    const graph = { nodes: [{ id: "dc1", type: "trigger_data_change", config: { changeType: "any", rowFilter: { status: "open" } } }] };
    expect(eventPassesDataChangeGate(graph, { event_id: "ev", type: "data_change", payload: { table: "t", kind: "insert" } })).toEqual({ passes: false, triggers: 1 });
  });

  it("still wakes when any one trigger matches (OR semantics across filters)", () => {
    const graph = {
      nodes: [
        { id: "dc1", type: "trigger_data_change", config: { changeType: "any", rowFilter: { status: "closed" } } },
        { id: "dc2", type: "trigger_data_change", config: { changeType: "any", rowFilter: { amount: 100 } } },
      ],
    };
    expect(eventPassesDataChangeGate(graph, row("insert"))).toEqual({ passes: true, triggers: 2 });
  });
});

describe("waitListenNodes / waitListenHold", () => {
  it("collects listener nodes and their configs", () => {
    const nodes = waitListenNodes({
      nodes: [
        { id: "a", type: "agent" },
        { id: "wait1", type: "wait_for_inbound", config: { listen: "message", hold: "2 hours" } },
        { id: "wait2", type: "wait_for_inbound", config: {} },
      ],
    });
    expect(nodes.map((n) => n.nodeId)).toEqual(["wait1", "wait2"]);
    expect(nodes[0].config.hold).toBe("2 hours");
  });

  it("returns the first hold declared among listener blocks", () => {
    const graph = {
      nodes: [
        { id: "wait1", type: "wait_for_inbound", config: { listen: "message", hold: "2 hours" } },
        { id: "wait2", type: "wait_for_inbound", config: { hold: "30 minutes" } },
      ],
    };
    expect(waitListenHold(graph)).toBe("2 hours");
  });

  it("returns undefined when no listener declares a hold", () => {
    expect(waitListenHold({ nodes: [{ id: "wait1", type: "wait_for_inbound", config: {} }] })).toBeUndefined();
  });
});