import { describe, it, expect } from "vitest";
import {
  parseFunctionInputs,
  getDeclaredFields,
  DEFAULT_SCHEMA,
  TYPE_OPTIONS,
} from "../src/flow/functionInputs";

describe("parseFunctionInputs", () => {
  it("defaults to passthrough for falsy/empty input", () => {
    expect(parseFunctionInputs(null)).toEqual(DEFAULT_SCHEMA);
    expect(parseFunctionInputs(undefined)).toEqual(DEFAULT_SCHEMA);
    expect(parseFunctionInputs("")).toEqual(DEFAULT_SCHEMA);
    expect(parseFunctionInputs({})).toEqual(DEFAULT_SCHEMA);
  });

  it("parses a workflowInputs schema", () => {
    const s = parseFunctionInputs({
      inputSource: "workflowInputs",
      workflowInputs: {
        values: [
          { name: "email", type: "string" },
          { name: "age", type: "number" },
        ],
      },
    });
    expect(s).toEqual({
      inputSource: "workflowInputs",
      workflowInputs: {
        values: [
          { name: "email", type: "string" },
          { name: "age", type: "number" },
        ],
      },
    });
  });

  it("drops unnamed or non-object field entries", () => {
    const s = parseFunctionInputs({
      inputSource: "workflowInputs",
      workflowInputs: {
        values: [
          null,
          { type: "string" },
          { name: "   ", type: "string" },
          { name: "valid", type: "boolean" },
        ],
      },
    });
    expect(s.inputSource === "workflowInputs" && s.workflowInputs.values).toEqual([
      { name: "valid", type: "boolean" },
    ]);
  });

  it("defaults a field's missing type to string", () => {
    const s = parseFunctionInputs({ inputSource: "workflowInputs", workflowInputs: { values: [{ name: "n" }] } });
    expect(s.inputSource === "workflowInputs" && s.workflowInputs.values[0]!.type).toBe("string");
  });

  it("parses a jsonExample schema", () => {
    const s = parseFunctionInputs({ inputSource: "jsonExample", jsonExample: '{"a":"x"}' });
    expect(s).toEqual({ inputSource: "jsonExample", jsonExample: '{"a":"x"}' });
  });

  it("parses passthrough", () => {
    expect(parseFunctionInputs({ inputSource: "passthrough" })).toEqual({ inputSource: "passthrough" });
  });

  it("treats unknown objects as passthrough", () => {
    expect(parseFunctionInputs({ inputSource: "bogus", nope: true })).toEqual(DEFAULT_SCHEMA);
  });

  it("migrates a legacy plain array of fields to workflowInputs", () => {
    const s = parseFunctionInputs([{ name: "x", type: "number" }, { name: "y" }]);
    expect(s.inputSource === "workflowInputs" && s.workflowInputs.values).toEqual([
      { name: "x", type: "number" },
      { name: "y", type: "string" },
    ]);
  });

  it("returns passthrough for an empty legacy array", () => {
    expect(parseFunctionInputs([])).toEqual(DEFAULT_SCHEMA);
  });
});

describe("getDeclaredFields", () => {
  it("returns workflowInputs values as-is", () => {
    const s = parseFunctionInputs({
      inputSource: "workflowInputs",
      workflowInputs: { values: [{ name: "a", type: "number" }] },
    });
    expect(getDeclaredFields(s)).toEqual([{ name: "a", type: "number" }]);
  });

  it("returns [] for passthrough", () => {
    expect(getDeclaredFields(DEFAULT_SCHEMA)).toEqual([]);
  });

  it("infers types from a jsonExample object", () => {
    const s = parseFunctionInputs({
      inputSource: "jsonExample",
      jsonExample: JSON.stringify({ name: "Alice", age: 30, active: true, tags: ["a"], meta: { k: 1 }, anything: null }),
    });
    expect(getDeclaredFields(s)).toEqual([
      { name: "name", type: "string" },
      { name: "age", type: "number" },
      { name: "active", type: "boolean" },
      { name: "tags", type: "array" },
      { name: "meta", type: "object" },
      { name: "anything", type: "any" },
    ]);
  });

  it("returns [] for an invalid/array jsonExample", () => {
    const bad = parseFunctionInputs({ inputSource: "jsonExample", jsonExample: "not json" });
    expect(getDeclaredFields(bad)).toEqual([]);
    const arr = parseFunctionInputs({ inputSource: "jsonExample", jsonExample: "[1,2]" });
    expect(getDeclaredFields(arr)).toEqual([]);
  });
});

describe("TYPE_OPTIONS", () => {
  it("exposes the six supported field types", () => {
    expect(TYPE_OPTIONS.map((o) => o.value)).toEqual([
      "string",
      "number",
      "boolean",
      "array",
      "object",
      "any",
    ]);
  });
});
