import { describe, expect, it } from "vitest";
import { constantTimeEqual, isValidSecretToken, verifyTelegramSecret } from "../src/telegram/verify";

describe("constantTimeEqual", () => {
  it("returns true for identical strings", () => {
    expect(constantTimeEqual("abc123", "abc123")).toBe(true);
    expect(constantTimeEqual("", "")).toBe(true);
    // special-but-legal secret token chars
    expect(constantTimeEqual("aB9_-Z", "aB9_-Z")).toBe(true);
  });

  it("returns false for any difference", () => {
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abc ")).toBe(false);
    expect(constantTimeEqual("abc", "abb")).toBe(false);
  });

  it("returns false on length mismatch (leaks only length)", () => {
    expect(constantTimeEqual("abc", "ab")).toBe(false);
    expect(constantTimeEqual("a", "aa")).toBe(false);
  });

  it("does not throw on very long inputs", () => {
    expect(constantTimeEqual("x".repeat(256), "x".repeat(256))).toBe(true);
  });
});

describe("verifyTelegramSecret", () => {
  it("verifies a matching stored secret vs echoed header", () => {
    expect(verifyTelegramSecret("s3cret_123", "s3cret_123")).toBe(true);
  });

  it("rejects a wrong or missing header", () => {
    expect(verifyTelegramSecret("s3cret_123", "WRONG")).toBe(false);
    expect(verifyTelegramSecret("s3cret_123", undefined)).toBe(false);
    expect(verifyTelegramSecret("s3cret_123", null)).toBe(false);
  });

  it("rejects when no secret is stored", () => {
    expect(verifyTelegramSecret(undefined, "s3cret_123")).toBe(false);
    expect(verifyTelegramSecret(null, "s3cret_123")).toBe(false);
  });
});

describe("isValidSecretToken", () => {
  it("accepts 1..256 chars of [A-Za-z0-9_-]", () => {
    expect(isValidSecretToken("a")).toBe(true);
    expect(isValidSecretToken("A".repeat(256))).toBe(true);
    expect(isValidSecretToken("AbC_09-zz")).toBe(true);
  });

  it("rejects empty, oversize, or illegal chars", () => {
    expect(isValidSecretToken("")).toBe(false);
    expect(isValidSecretToken("b".repeat(257))).toBe(false);
    expect(isValidSecretToken("has space")).toBe(false);
    expect(isValidSecretToken("slash/char")).toBe(false);
    expect(isValidSecretToken("dot.char")).toBe(false);
  });
});