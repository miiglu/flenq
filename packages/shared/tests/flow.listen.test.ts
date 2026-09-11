import { describe, expect, it } from "vitest";
import {
  eventPassesListenGate,
  inboundEventMatches,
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