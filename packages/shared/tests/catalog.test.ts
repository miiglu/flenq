import { describe, it, expect } from "vitest";
import { BLOCK_TYPES, getBlockType } from "../src/catalog/blocks";
import { CATALOG_GROUP } from "../src/enums";

describe("telegram_input catalog entry", () => {
  it("declares an Integrations block with no inputs and a main output", () => {
    const def = getBlockType("telegram_input");
    expect(def).toBeDefined();
    expect(def!.group).toBe(CATALOG_GROUP.Integrations);
    expect(def!.inputs).toHaveLength(0);
    expect(def!.outputs).toContain("main");
    expect(def!.executor).toBe("chat_input");
  });

  it("has a jargon-free user-facing explainer in the inspector (notice)", () => {
    const def = BLOCK_TYPES.telegram_input!;
    const notice = def.properties.find((p) => p.type === "notice");
    expect(notice?.noticeText).toBeDefined();
    expect(notice?.noticeText).not.toContain("{{");
  });
});

describe("telegram_output catalog entry", () => {
  it("declares an Integrations block with a main input and no outputs", () => {
    const def = getBlockType("telegram_output");
    expect(def).toBeDefined();
    expect(def!.group).toBe(CATALOG_GROUP.Integrations);
    expect(def!.inputs).toContain("main");
    expect(def!.outputs).toHaveLength(0);
    expect(def!.executor).toBe("chat_output");
  });

  it("has a jargon-free user-facing explainer in the inspector (notice)", () => {
    const def = BLOCK_TYPES.telegram_output!;
    const notice = def.properties.find((p) => p.type === "notice");
    expect(notice?.noticeText).toBeDefined();
    expect(notice?.noticeText).not.toContain("{{");
  });
});

describe("wait_for_inbound catalog entry", () => {
  it("declares the block in the Triggers group with a main output", () => {
    const def = getBlockType("wait_for_inbound");
    expect(def).toBeDefined();
    expect(def!.group).toBe(CATALOG_GROUP.Triggers);
    expect(def!.outputs).toContain("main");
    expect(def!.executor).toBe("wait_for_inbound");
  });

  it("has a jargon-free user-facing explainer in the inspector (notice)", () => {
    const def = BLOCK_TYPES.wait_for_inbound!;
    const notice = def.properties.find((p) => p.type === "notice");
    expect(notice?.noticeText).toBeDefined();
    expect(notice?.noticeText).not.toContain("{{");
  });
});

describe("trigger_data_change catalog entry", () => {
  it("declares a trigger block with no inputs, a main output, and plain explainer", () => {
    const def = getBlockType("trigger_data_change");
    expect(def).toBeDefined();
    expect(def!.group).toBe(CATALOG_GROUP.Triggers);
    expect(def!.inputs).toHaveLength(0);
    expect(def!.outputs).toContain("main");
    expect(def!.executor).toBe("trigger_data_change");

    const notice = def!.properties.find((p) => p.type === "notice");
    expect(notice?.noticeText).toBeDefined();
    expect(notice?.noticeText).not.toContain("{{");
  });

  it("offers connection, table, watch mode (platform default) and a poll interval (min 10s)", () => {
    const def = BLOCK_TYPES.trigger_data_change!;

    const connection = def.properties.find((p) => p.name === "connection");
    expect(connection?.type).toBe("options");
    expect(connection?.loadOptionsMethod).toBe("connections");

    const table = def.properties.find((p) => p.name === "table");
    expect(table?.type).toBe("string");

    const watchMode = def.properties.find((p) => p.name === "watchMode");
    expect(watchMode?.type).toBe("options");
    expect((watchMode as { options?: Array<{ value: string }> } | undefined)?.options?.map((o) => o.value)).toEqual(["platform", "poll", "webhook"]);
    expect(watchMode?.defaultValue).toBe("platform");

    const pollInterval = def.properties.find((p) => p.name === "pollInterval");
    expect(pollInterval?.type).toBe("number");
    expect((pollInterval as { min?: number } | undefined)?.min).toBe(10);
    expect(pollInterval?.defaultValue).toBe(60);
  });

  it("declares the row-change type ('any' default, insert/update/delete offered)", () => {
    const def = BLOCK_TYPES.trigger_data_change!;
    const changeType = def.properties.find((p) => p.name === "changeType");
    expect(changeType?.type).toBe("options");
    expect((changeType as { options?: Array<{ value: string }> } | undefined)?.options?.map((o) => o.value)).toEqual(["any", "insert", "update", "delete"]);
    expect(changeType?.defaultValue).toBe("any");
  });
});