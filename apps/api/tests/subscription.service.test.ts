import { describe, it, expect, vi, beforeEach } from "vitest";
import * as service from "../src/modules/subscriptions/subscription.service";
import type { ApiDb } from "../src/db/client";

const repo = vi.hoisted(() => ({
  listSubscriptions: vi.fn(),
  createSubscription: vi.fn(),
}));

vi.mock("../src/modules/subscriptions/subscription.repo", () => repo);

const db = {} as ApiDb;
const sub = { id: "s1", userId: "u1", amountMonthly: 1000, status: "active", createdAt: "", startedAt: "" };

describe("subscription.service", () => {
  beforeEach(() => {
    for (const k of Object.keys(repo)) (repo as any)[k].mockReset();
  });

  it("listSubscriptions scopes to own user id for non-all roles", async () => {
    repo.listSubscriptions.mockResolvedValue([sub]);
    await service.listSubscriptionsService(db, { id: "u1", role: "user" });
    expect(repo.listSubscriptions).toHaveBeenCalledWith(db, "u1");
  });

  it("listSubscriptions returns all rows for admin", async () => {
    repo.listSubscriptions.mockResolvedValue([sub]);
    await service.listSubscriptionsService(db, { id: "admin", role: "admin" });
    expect(repo.listSubscriptions).toHaveBeenCalledWith(db);
  });

  it("createSubscription persists integer minor-unit amount with owner set to caller", async () => {
    repo.createSubscription.mockResolvedValue(sub);
    await service.createSubscriptionService(db, { id: "u1", role: "user" }, { amountMonthly: 1500 });
    expect(repo.createSubscription).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ userId: "u1", amountMonthly: 1500, status: "active" }),
    );
  });
});
