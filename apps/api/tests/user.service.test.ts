import { describe, it, expect, vi, beforeEach } from "vitest";
import * as service from "../src/modules/users/user.service";
import type { ApiDb } from "../src/db/client";

const repo = vi.hoisted(() => ({
  listUsers: vi.fn(),
  getUser: vi.fn(),
  updateUser: vi.fn(),
  createUser: vi.fn(),
}));

vi.mock("../src/modules/users/user.repo", () => repo);

const db = {} as ApiDb;
const user = { id: "u1", email: "a@b.com", role: "user", createdAt: "", updatedAt: "" };

describe("user.service", () => {
  beforeEach(() => {
    for (const k of Object.keys(repo)) (repo as any)[k].mockReset();
  });

  it("listUsers throws 403 without users:list / users:read:all", async () => {
    await expect(service.listUsersService(db, { id: "u1", role: "developer" })).rejects.toMatchObject({ status: 403 });
  });

  it("listUsers calls repo for admin", async () => {
    repo.listUsers.mockResolvedValue([user]);
    await service.listUsersService(db, { id: "admin", role: "admin" });
    expect(repo.listUsers).toHaveBeenCalled();
  });

  it("getUser throws 404 when missing", async () => {
    repo.getUser.mockResolvedValue(null);
    await expect(service.getUserService(db, { id: "admin", role: "admin" }, "nx")).rejects.toMatchObject({ status: 404 });
  });

  it("getUser throws 403 when not self and no read:all", async () => {
    repo.getUser.mockResolvedValue(user);
    await expect(service.getUserService(db, { id: "u2", role: "developer" }, "u1")).rejects.toMatchObject({ status: 403 });
  });

  it("getUser returns own record", async () => {
    repo.getUser.mockResolvedValue(user);
    const res = await service.getUserService(db, { id: "u1", role: "user" }, "u1");
    expect(res.email).toBe("a@b.com");
  });

  it("updateUser forbids role change by non-admin", async () => {
    repo.updateUser.mockResolvedValue(user);
    await expect(
      service.updateUserService(db, { id: "u1", role: "developer" }, "u1", { role: "admin" }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("updateUser forbids editing another user's record as non-admin", async () => {
    await expect(
      service.updateUserService(db, { id: "u1", role: "developer" }, "u2", { name: "x" }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("updateUser allows admin to change own role", async () => {
    repo.updateUser.mockResolvedValue({ ...user, role: "admin" });
    const res = await service.updateUserService(db, { id: "admin", role: "admin" }, "admin", { role: "admin" });
    expect(res.role).toBe("admin");
  });
});
