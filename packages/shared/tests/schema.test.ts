import { describe, it, expect } from "vitest";
import { FlowGraph, parseFlowGraph, outgoingEdgeIndex, incomingEdgeIndex } from "../src/flow/graph";
import { Message, InboundEvent } from "../src/message/message";
import { ConditionSchema, EXAMPLE_CONDITION } from "../src/conditions/schema";
import { BLOCK_TYPES, listBlockTypes, getBlockType } from "../src/catalog/blocks";
import { TABLES } from "../src/db/schema";

const validGraph = {
  nodes: [
    { id: "a", type: "chat_input", position: { x: 0, y: 0 }, config: {} },
    { id: "b", type: "condition", position: { x: 100, y: 0 }, config: { conditions: EXAMPLE_CONDITION } },
  ],
  edges: [{ id: "e1", source: "a", target: "b", sourceHandle: "main" }],
};

describe("FlowGraph", () => {
  it("parses a valid graph", () => {
    const graph: FlowGraph = parseFlowGraph(validGraph);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.edges).toHaveLength(1);
  });

  it("defaults missing node config to {}", () => {
    const graph = parseFlowGraph({
      nodes: [{ id: "a", type: "x", position: { x: 0, y: 0 } }],
      edges: [],
    });
    expect(graph.nodes[0]!.config).toEqual({});
  });

  it("rejects a graph missing required node fields", () => {
    expect(() => parseFlowGraph({ nodes: [{ id: "a", type: "x" }], edges: [] })).toThrow();
  });

  it("builds outgoing and incoming edge indexes", () => {
    const graph = parseFlowGraph(validGraph);
    expect(outgoingEdgeIndex(graph).get("a")).toHaveLength(1);
    expect(incomingEdgeIndex(graph).get("b")).toHaveLength(1);
    expect(outgoingEdgeIndex(graph).get("nope")).toBeUndefined();
  });
});

describe("Message", () => {
  it("parses a minimal message", () => {
    const msg = Message.parse({ session_id: "s1", sender: "User", text: "hi" });
    expect(msg.session_id).toBe("s1");
  });

  it("rejects a message without session_id", () => {
    expect(() => Message.parse({ sender: "User", text: "hi" })).toThrow();
  });

  it("rejects an unknown role", () => {
    expect(() => Message.parse({ session_id: "s1", sender: "Bot", text: "hi" })).toThrow();
  });
});

describe("InboundEvent", () => {
  it("parses a message event", () => {
    const evt = InboundEvent.parse({ event_id: "1", instance_id: "i1", type: "message" });
    expect(evt.type).toBe("message");
  });

  it("parses a data_change event (poll trigger)", () => {
    const evt = InboundEvent.parse({
      event_id: "1",
      instance_id: "i1",
      type: "data_change",
      channel: "trigger",
      payload: { table: "orders", rows: [{ id: 9 }] },
    });
    expect(evt.type).toBe("data_change");
  });

  it("rejects unknown event type", () => {
    expect(() => InboundEvent.parse({ event_id: "1", instance_id: "i1", type: "bogus" })).toThrow();
  });
});

describe("ConditionSchema", () => {
  it("accepts the canonical example", () => {
    expect(ConditionSchema.safeParse(EXAMPLE_CONDITION).success).toBe(true);
  });

  it("defaults options and combinator", () => {
    const parsed = ConditionSchema.parse({ conditions: [] });
    expect(parsed.combinator).toBe("and");
    expect(parsed.options.caseSensitive).toBe(true);
  });
});

describe("catalog", () => {
  it("exposes all catalog block types", () => {
    expect(listBlockTypes().length).toBeGreaterThanOrEqual(10);
    for (const type of ["trigger_http_webhook", "condition", "ai", "browser", "chat_input", "chat_output"]) {
      expect(getBlockType(type)).toBeDefined();
    }
    expect(Object.keys(BLOCK_TYPES)).toHaveLength(listBlockTypes().length);
  });

  it("declares condition outputs as true/false", () => {
    expect(getBlockType("condition")?.outputs).toEqual(["main", "main"]);
    expect(getBlockType("condition")?.outputNames).toEqual(["true", "false"]);
  });
});

describe("D1 tables", () => {
  it("registers the expected table names", () => {
    expect(TABLES).toContain("users");
    expect(TABLES).toContain("royalty_ledger");
  });
});
