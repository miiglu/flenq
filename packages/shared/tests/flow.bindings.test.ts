import { describe, it, expect } from "vitest";
import {
  resolveBinding,
  resolveNodeConfig,
  isBinding,
} from "../src/flow/bindings";

const outputs = {
  trig: { body: { price: 42 }, msg: "hello" },
  empty: {},
};

describe("resolveBinding", () => {
  it("returns non-string values as-is", () => {
    expect(resolveBinding(42, { outputs })).toBe(42);
    expect(resolveBinding(null, { outputs })).toBeNull();
    expect(resolveBinding({ a: 1 }, { outputs })).toEqual({ a: 1 });
  });

  it("resolves a direct node output", () => {
    expect(resolveBinding("{{step.trig.msg}}", { outputs })).toBe("hello");
  });

  it("resolves a deep field path", () => {
    expect(resolveBinding("{{step.trig.body.price}}", { outputs })).toBe(42);
  });

  it("resolves the whole node output when no field", () => {
    expect(resolveBinding("{{step.trig}}", { outputs })).toEqual({ body: { price: 42 }, msg: "hello" });
  });

  it("returns undefined for missing node or field", () => {
    expect(resolveBinding("{{step.missing.msg}}", { outputs })).toBeUndefined();
    expect(resolveBinding("{{step.trig.missing}}", { outputs })).toBeUndefined();
    expect(resolveBinding("{{step.empty.anything}}", { outputs })).toBeUndefined();
  });

  it("returns non-matching strings verbatim", () => {
    expect(resolveBinding("plain text", { outputs })).toBe("plain text");
    expect(resolveBinding("{{not-a-binding}}", { outputs })).toBe("{{not-a-binding}}");
  });

  it("handles whitespace around the binding", () => {
    expect(resolveBinding("  {{step.trig.msg}}  ", { outputs })).toBe("hello");
  });
});

describe("resolveNodeConfig", () => {
  it("resolves each bound value and leaves literals untouched", () => {
    const config = { a: "{{step.trig.msg}}", b: 5, c: "static" };
    const result = resolveNodeConfig(config, { outputs });
    expect(result).toEqual({ a: "hello", b: 5, c: "static" });
  });

  it("does not mutate the input", () => {
    const config = { a: "{{step.trig.msg}}" };
    resolveNodeConfig(config, { outputs: { trig: { msg: "x" } } });
    expect(config.a).toBe("{{step.trig.msg}}");
  });
});

describe("isBinding", () => {
  it("identifies binding strings", () => {
    expect(isBinding("{{step.trig.msg}}")).toBe(true);
    expect(isBinding("plain")).toBe(false);
    expect(isBinding(123)).toBe(false);
  });
});
