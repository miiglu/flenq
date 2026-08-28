import { describe, it, expect } from "vitest";
import {
  evaluateCondition,
  evaluateConditions,
} from "../src/conditions/evaluator";
import type { Condition } from "../src/conditions/schema";

const baseOptions = { caseSensitive: true, typeValidation: "strict" as const };

function cond(partial: Partial<Condition>): Condition {
  return {
    leftValue: undefined,
    rightValue: undefined,
    operator: { type: "any", operation: "equals" },
    ...partial,
  } as Condition;
}

describe("evaluateCondition", () => {
  describe("empty / notEmpty", () => {
    it("treats null/undefined/empty-string as empty", () => {
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "empty" }, leftValue: null }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "empty" }, leftValue: "" }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "empty" }, leftValue: undefined }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "empty" }, leftValue: "x" }), baseOptions)).toBe(false);
    });

    it("treats empty array as empty", () => {
      expect(evaluateCondition(cond({ operator: { type: "array", operation: "empty" }, leftValue: [] }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "array", operation: "empty" }, leftValue: [1] }), baseOptions)).toBe(false);
    });

    it("notEmpty is the inverse", () => {
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "notEmpty" }, leftValue: "hi" }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "notEmpty" }, leftValue: "" }), baseOptions)).toBe(false);
    });
  });

  describe("string", () => {
    it("equals respects case sensitivity", () => {
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "equals" }, leftValue: "abc", rightValue: "abc" }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "equals" }, leftValue: "ABC", rightValue: "abc" }), baseOptions)).toBe(false);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "equals" }, leftValue: "ABC", rightValue: "abc" }), { ...baseOptions, caseSensitive: false })).toBe(true);
    });

    it("notEquals", () => {
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "notEquals" }, leftValue: "a", rightValue: "b" }), baseOptions)).toBe(true);
    });

    it("contains", () => {
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "contains" }, leftValue: "hello world", rightValue: "world" }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "contains" }, leftValue: "hello", rightValue: "zzz" }), baseOptions)).toBe(false);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "contains" }, leftValue: "Hello", rightValue: "hello" }), { ...baseOptions, caseSensitive: false })).toBe(true);
    });

    it("startsWith / endsWith", () => {
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "startsWith" }, leftValue: "apple", rightValue: "ap" }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "startsWith" }, leftValue: "apple", rightValue: "le" }), baseOptions)).toBe(false);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "endsWith" }, leftValue: "apple", rightValue: "le" }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "endsWith" }, leftValue: "apple", rightValue: "zz" }), baseOptions)).toBe(false);
    });

    it("regex matches and invalid regex returns false", () => {
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "regex" }, leftValue: "abc123", rightValue: "^[a-z]+\\d+$" }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "regex" }, leftValue: "abc123", rightValue: "^\\d+$" }), baseOptions)).toBe(false);
      expect(evaluateCondition(cond({ operator: { type: "string", operation: "regex" }, leftValue: "abc", rightValue: "[" }), baseOptions)).toBe(false);
    });
  });

  describe("number", () => {
    const op = (operation: Condition["operator"]["operation"]) => cond({ operator: { type: "number", operation }, leftValue: 5, rightValue: 10 });
    it("equals coerces numeric strings", () => {
      expect(evaluateCondition(cond({ operator: { type: "number", operation: "equals" }, leftValue: "5", rightValue: 5 }), baseOptions)).toBe(true);
    });
    it("gt / lt / gte / lte", () => {
      expect(evaluateCondition(op("gt"), baseOptions)).toBe(false);
      expect(evaluateCondition(op("lt"), baseOptions)).toBe(true);
      expect(evaluateCondition(op("gte"), baseOptions)).toBe(false);
      expect(evaluateCondition(op("lte"), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "number", operation: "gte" }, leftValue: "nan", rightValue: 10 }), baseOptions)).toBe(false);
    });
  });

  describe("boolean", () => {
    it("true / false operators", () => {
      expect(evaluateCondition(cond({ operator: { type: "boolean", operation: "true" }, leftValue: true }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "boolean", operation: "true" }, leftValue: "true" }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "boolean", operation: "false" }, leftValue: false }), baseOptions)).toBe(true);
    });
  });

  describe("dateTime", () => {
    const earlier = "2026-01-01T00:00:00Z";
    const later = "2026-06-01T00:00:00Z";
    it("after / before", () => {
      expect(evaluateCondition(cond({ operator: { type: "dateTime", operation: "after" }, leftValue: later, rightValue: earlier }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "dateTime", operation: "after" }, leftValue: earlier, rightValue: later }), baseOptions)).toBe(false);
      expect(evaluateCondition(cond({ operator: { type: "dateTime", operation: "before" }, leftValue: earlier, rightValue: later }), baseOptions)).toBe(true);
    });
    it("invalid dates do not throw and return false", () => {
      expect(evaluateCondition(cond({ operator: { type: "dateTime", operation: "after" }, leftValue: "nope", rightValue: later }), baseOptions)).toBe(false);
    });
  });

  describe("array", () => {
    it("contains / lengthEquals", () => {
      expect(evaluateCondition(cond({ operator: { type: "array", operation: "contains" }, leftValue: [1, 2, 3], rightValue: 2 }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "array", operation: "lengthEquals" }, leftValue: [1, 2], rightValue: 2 }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "array", operation: "lengthGt" }, leftValue: [1, 2, 3], rightValue: 2 }), baseOptions)).toBe(true);
      expect(evaluateCondition(cond({ operator: { type: "array", operation: "lengthLt" }, leftValue: [1], rightValue: 2 }), baseOptions)).toBe(true);
    });
  });

  it("routes unmatched / unknown operators to false", () => {
    expect(evaluateCondition(cond({ operator: { type: "any", operation: "nope" as never }, leftValue: 1, rightValue: 2 }), baseOptions)).toBe(false);
  });
});

describe("evaluateConditions", () => {
  it("joins single condition with default (and)", () => {
    const schema = {
      combinator: "and" as const,
      options: baseOptions,
      conditions: [{ operator: { type: "number", operation: "lt" }, leftValue: 5, rightValue: 10 }],
    };
    expect(evaluateConditions(schema)).toBe(true);
  });

  it("combines with AND", () => {
    const schema = {
      combinator: "and" as const,
      options: baseOptions,
      conditions: [
        { operator: { type: "number", operation: "gt" }, leftValue: 5, rightValue: 1 },
        { operator: { type: "number", operation: "lt" }, leftValue: 5, rightValue: 10 },
      ],
    };
    expect(evaluateConditions(schema)).toBe(true);
    const failing = { ...schema, conditions: [
      { operator: { type: "number", operation: "gt" }, leftValue: 0, rightValue: 1 },
      { operator: { type: "number", operation: "lt" }, leftValue: 5, rightValue: 10 },
    ] };
    expect(evaluateConditions(failing)).toBe(false);
  });

  it("combines with OR", () => {
    const schema = {
      combinator: "or" as const,
      options: baseOptions,
      conditions: [
        { operator: { type: "number", operation: "gt" }, leftValue: 9, rightValue: 1 },
        { operator: { type: "number", operation: "lt" }, leftValue: 5, rightValue: 10 },
      ],
    };
    expect(evaluateConditions(schema)).toBe(true);
  });

  it("resolves bindings through the resolve callback", () => {
    const schema = {
      combinator: "and" as const,
      options: baseOptions,
      conditions: [
        { operator: { type: "number", operation: "lt" }, leftValue: "{{step.trig.body.price}}", rightValue: 30 },
      ],
    };
    const resolver = (v: unknown) => (v === "{{step.trig.body.price}}" ? 25 : v);
    expect(evaluateConditions(schema, resolver)).toBe(true);
    expect(evaluateConditions(schema)).toBe(false); // unresolvable string ≠ true
  });

  it("defaults options when omitted", () => {
    const schema = {
      combinator: "and" as const,
      conditions: [{ operator: { type: "number", operation: "lt" }, leftValue: 5, rightValue: 10 }],
    };
    expect(evaluateConditions(schema)).toBe(true);
  });
});
