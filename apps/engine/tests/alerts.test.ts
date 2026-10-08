import { afterEach, describe, expect, it, vi } from "vitest";
import { alertQueueName, journalFailure } from "../src/alerts";
import { queueMessages } from "../src/handlers";

type Row = Record<string, unknown>;

function fakeDb() {
  const run = vi.fn().mockResolvedValue(undefined);
  const values = vi.fn((row: Row) => ({ run }));
  const insert = vi.fn(() => ({ values }));
  return {
    db: { insert } as never,
    insert,
    values,
    run,
  };
}

describe("journalFailure", () => {
  it("inserts an error row with node id, message and extras", async () => {
    const { db, insert, values, run } = fakeDb();
    await journalFailure(db, {
      instanceId: "flow-x-tg_1",
      nodeId: "trigger.dormant",
      turn: 4,
      error: "connection resolve failed",
      extra: { connection: "prod-db" },
    });
    expect(insert).toHaveBeenCalledTimes(1);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        instanceId: "flow-x-tg_1",
        nodeId: "trigger.dormant",
        success: 0,
        status: "error",
        error: "connection resolve failed",
        turn: 4,
        outputJson: JSON.stringify({ connection: "prod-db" }),
      }),
    );
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("defaults turn to 0 and tolerates no extras", async () => {
    const { db, values } = fakeDb();
    await journalFailure(db, { instanceId: "i", nodeId: "cron.queue.failed", error: "boom" });
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ turn: 0, outputJson: "{}" }));
  });

  it("never throws when the db write rejects", async () => {
    const run = vi.fn().mockRejectedValue(new Error("d1 down"));
    const db = { insert: () => ({ values: () => ({ run }) }) } as never;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      journalFailure(db, { instanceId: "i", nodeId: "trigger.failed", error: "x" }),
    ).resolves.toBeUndefined();
    warn.mockRestore();
  });

  it("never throws when insert itself throws", async () => {
    const db = {
      insert() {
        throw new Error("drizzle exploded");
      },
    } as never;
    await expect(journalFailure(db, { instanceId: "i", nodeId: "x", error: "y" })).resolves.toBeUndefined();
  });
});

describe("alert queue dispatch", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("alertQueueName suffixes per environment", () => {
    expect(alertQueueName({ FLENQ_ENV: "development" })).toBe("flenq-platform-alerts");
    expect(alertQueueName({ FLENQ_ENV: "staging" })).toBe("flenq-platform-alerts-staging");
    expect(alertQueueName({ FLENQ_ENV: "production" })).toBe("flenq-platform-alerts-prod");
  });

  it("routes alert-queue batches to the strict consumer", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchImpl);
    const batch = {
      queue: "flenq-platform-alerts",
      messages: [{ body: { kind: "run", error: "boom", ts: "t" }, retry: vi.fn(), ack: () => {} }],
    } as unknown as MessageBatch<unknown>;
    const env = { FLENQ_ENV: "development", ALERT_WEBHOOK_URL: "https://hooks.example/alerts" } as never;
    await queueMessages(batch, env);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((batch.messages[0] as { retry: ReturnType<typeof vi.fn> }).retry).not.toHaveBeenCalled();
  });

  it("retries the message when delivery fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn().mockResolvedValue(new Response("err", { status: 500 }));
    vi.stubGlobal("fetch", fetchImpl);
    const retry = vi.fn();
    const batch = {
      queue: "flenq-platform-alerts",
      messages: [{ body: { kind: "cron", error: "queue write failed", ts: "t" }, retry, ack: () => {} }],
    } as unknown as MessageBatch<unknown>;
    const env = { FLENQ_ENV: "development", ALERT_WEBHOOK_URL: "https://hooks.example/alerts" } as never;
    await queueMessages(batch, env);
    expect(retry).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
  });

  it("never reaches the inbound-event path (alert payload is not an InboundEvent)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchImpl);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const batch = {
      queue: "flenq-platform-alerts",
      messages: [{ body: { kind: "dormant", error: "poll stopped", ts: "t" }, retry: vi.fn(), ack: () => {} }],
    } as unknown as MessageBatch<unknown>;
    const env = { FLENQ_ENV: "development", ALERT_WEBHOOK_URL: "https://hooks.example/alerts" } as never;
    await queueMessages(batch, env);
    expect(warn).not.toHaveBeenCalledWith("inbound.invalid", expect.anything(), expect.anything());
    warn.mockRestore();
  });
});

describe("inbound queue give-up alerts", () => {
  afterEach(() => vi.unstubAllGlobals());

  const destEnv = { FLENQ_ENV: "development", ALERT_WEBHOOK_URL: "https://hooks.example/alerts" } as never;

  function batchOf(body: unknown, attempts: number) {
    const retry = vi.fn();
    return {
      batch: {
        queue: "flenq-inbound-chat",
        messages: [{ body, retry, ack: () => {}, attempts }],
      } as unknown as MessageBatch<unknown>,
      retry,
    };
  }

  it("alerts on a poison (unparseable) message at the final attempts", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchImpl);
    const { batch, retry } = batchOf({ nope: true }, 3);
    await queueMessages(batch, destEnv);
    expect(retry).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const init = (fetchImpl.mock.calls[0] as [unknown, RequestInit])[1];
    const body = JSON.parse(init.body as string);
    expect(body.kind).toBe("queue");
    expect(body.source).toBe("engine");
    expect(body.error).toContain("unparseable message");
    expect(body.extra.attempts).toBe(3);
  });

  it("does not alert on early poison retries (attempt 1)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchImpl);
    const { batch, retry } = batchOf({ nope: true }, 1);
    await queueMessages(batch, destEnv);
    expect(retry).toHaveBeenCalledOnce();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  function failingResumeEnv() {
    return {
      FLENQ_ENV: "development",
      ALERT_WEBHOOK_URL: "https://hooks.example/alerts",
      SESSION_STATE: { get: vi.fn(async () => null), put: vi.fn(async () => {}) },
      AGENT_WORKFLOW: {
        get: vi.fn(async () => ({
          status: vi.fn(async () => {
            throw new Error("workflow registry down");
          }),
        })),
      },
    } as never;
  }

  const validEvent = (instanceId: string) => ({
    event_id: `e-${instanceId}`,
    type: "message",
    instance_id: instanceId,
    message: { text: "hi", session_id: "s1", sender: "User" },
  });

  it("alerts before rethrowing a processing failure on the final attempts", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchImpl);
    const { batch } = batchOf(validEvent("inst-final-a"), 3);
    await expect(queueMessages(batch, failingResumeEnv())).rejects.toThrow("workflow registry down");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const init = (fetchImpl.mock.calls[0] as [unknown, RequestInit])[1];
    const body = JSON.parse(init.body as string);
    expect(body.kind).toBe("queue");
    expect(body.source).toBe("engine");
    expect(body.instanceId).toBe("inst-final-a");
    expect(body.error).toContain("workflow registry down");
  });

  it("does not alert when a processing failure retries early (attempt 1)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchImpl);
    const { batch } = batchOf(validEvent("inst-early-a"), 1);
    await expect(queueMessages(batch, failingResumeEnv())).rejects.toThrow("workflow registry down");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
