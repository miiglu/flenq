import { describe, expect, it } from "vitest";
import { wantsNewFlow } from "../src/durable/new-flow-intent";

describe("wantsNewFlow", () => {
  it("allows explicit new-flow wording", () => {
    expect(wantsNewFlow("create a new flow called Order Confirmation")).toBe(true);
    expect(wantsNewFlow("make another flow, called Shipment Tracking")).toBe(true);
    expect(wantsNewFlow("build a separate workflow for refunds")).toBe(true);
    expect(wantsNewFlow("start a fresh automation")).toBe(true);
    expect(wantsNewFlow("open a different flow please")).toBe(true);
    expect(wantsNewFlow("plan a second canvas")).toBe(true);
    expect(wantsNewFlow("set up a new flow")).toBe(true);
  });

  it("allows start-over / from-scratch phrasing without the word flow", () => {
    expect(wantsNewFlow("start over")).toBe(true);
    expect(wantsNewFlow("let's start fresh")).toBe(true);
    expect(wantsNewFlow("wipe it and start from scratch")).toBe(true);
    expect(wantsNewFlow("fresh start, new idea")).toBe(true);
  });

  it("allows a bare 'new flow' request", () => {
    expect(wantsNewFlow("new flow")).toBe(true);
    expect(wantsNewFlow("another flow for the warehouse")).toBe(true);
    expect(wantsNewFlow("yes, a fresh flow")).toBe(true);
  });

  it("rejects keep-building wording (the stuck-loop case)", () => {
    expect(wantsNewFlow("")).toBe(false);
    expect(wantsNewFlow("yes go on")).toBe(false);
    expect(wantsNewFlow("keep going")).toBe(false);
    expect(wantsNewFlow("add a webhook block")).toBe(false);
    expect(wantsNewFlow("save it")).toBe(false);
    expect(wantsNewFlow("test the tracker")).toBe(false);
    expect(wantsNewFlow("connect those two now")).toBe(false);
    expect(wantsNewFlow("that's great, continue")).toBe(false);
  });
});