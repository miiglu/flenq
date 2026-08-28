import { describe, it, expect } from "vitest";
import { hasPermission } from "../src/rbac/roles";

describe("rbac", () => {
  it("admin has all", () => {
    expect(hasPermission("admin", "users:list")).toBe(true);
    expect(hasPermission("admin", "templates:approve")).toBe(true);
    expect(hasPermission("admin", "ledger:triggerPayout")).toBe(true);
  });

  it("user cannot approve templates", () => {
    expect(hasPermission("user", "templates:approve")).toBe(false);
    expect(hasPermission("developer", "templates:approve")).toBe(false);
  });

  it("developer can publish but not approve", () => {
    expect(hasPermission("developer", "templates:publish")).toBe(true);
    expect(hasPermission("developer", "templates:approve")).toBe(false);
  });

  it("user can read own journals but not all", () => {
    expect(hasPermission("user", "journals:read:own")).toBe(true);
    expect(hasPermission("user", "journals:read:all")).toBe(false);
  });
});
