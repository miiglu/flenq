import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { HttpError } from "../src/lib/errors";
import type { Env } from "../src/env";
import type { AuthUser } from "../src/middleware/auth";
import * as service from "../src/modules/telegram/telegram.service";

const repo = vi.hoisted(() => ({
  createTelegramConnection: vi.fn(),
  listTelegramConnections: vi.fn(),
  getTelegramConnection: vi.fn(),
  updateTelegramConnection: vi.fn(),
  deleteTelegramConnection: vi.fn(),
}));

vi.mock("../src/modules/telegram/telegram.repo", () => repo);

const secrets = vi.hoisted(() => ({
  createSecretService: vi.fn(),
  resolveConnectionSecretValue: vi.fn(),
}));

vi.mock("../src/modules/secrets/secrets.service", () => secrets);

const instances = vi.hoisted(() => ({
  createInstanceService: vi.fn(),
  controlInstanceService: vi.fn(),
}));

vi.mock("../src/modules/instances/instance.service", () => instances);

const instanceRepo = vi.hoisted(() => ({
  getInstance: vi.fn(),
}));

vi.mock("../src/modules/instances/instance.repo", () => instanceRepo);

const agents = vi.hoisted(() => ({
  getAgent: vi.fn(),
}));

vi.mock("../src/modules/agents/agent.repo", () => agents);

const user: AuthUser = { id: "u1", role: "user" };
const db = {} as never;

function env(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as never,
    SESSION_STATE: {} as never,
    FLENQ_ENV: "test",
    SECRETS_KEY: "master-key",
    TELEGRAM_API_BASE: "https://api.example.org",
    WEBHOOK_ORIGIN: "https://telegram.flenq.com",
    ...overrides,
  } as Env;
}

function conn(overrides: Record<string, unknown> = {}) {
  return {
    id: "tg1",
    ownerId: "u1",
    name: "My Bot",
    type: "telegram",
    scope: "generic",
    config: { bot: { id: 42, username: "my_bot", name: "My Bot" }, instanceId: null, agentId: null },
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
    ...overrides,
  } as never;
}

beforeEach(() => {
  for (const k of Object.keys(repo)) (repo as any)[k].mockReset();
  for (const k of Object.keys(secrets)) (secrets as any)[k].mockReset();
  for (const k of Object.keys(instances)) (instances as any)[k].mockReset();
  for (const k of Object.keys(agents)) (agents as any)[k].mockReset();
  for (const k of Object.keys(instanceRepo)) (instanceRepo as any)[k].mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("stampTelegramOutputs", () => {
  it("stamps connectionId on chat_output nodes that are telegram or unset", () => {
    const graph = {
      nodes: [
        { id: "n1", type: "chat_input", position: { x: 0, y: 0 }, config: {} },
        { id: "n2", type: "chat_output", position: { x: 0, y: 0 }, config: { channel: "telegram" } },
        { id: "n3", type: "chat_output", position: { x: 0, y: 0 }, config: {} },
        { id: "n4", type: "chat_output", position: { x: 0, y: 0 }, config: { channel: "web_chat" } },
      ],
      edges: [],
    };
    const out = service.stampTelegramOutputs(graph, "tg1") as { nodes: { id: string; config: Record<string, unknown> }[] };
    const byId = Object.fromEntries(out.nodes.map((n) => [n.id, n.config]));
    expect(byId["n2"]).toMatchObject({ channel: "telegram", connectionId: "tg1" });
    expect(byId["n3"]).toMatchObject({ channel: "telegram", connectionId: "tg1" });
    expect(byId["n1"]).not.toHaveProperty("connectionId");
    expect(byId["n4"]).not.toHaveProperty("connectionId");
    expect(byId["n4"].channel).toBe("web_chat");
  });

  it("stamps connectionId on standalone telegram_output nodes without touching their channel", () => {
    const graph = {
      nodes: [
        { id: "n1", type: "telegram_output", position: { x: 0, y: 0 }, config: {} },
        { id: "n2", type: "telegram_input", position: { x: 0, y: 0 }, config: {} },
      ],
      edges: [],
    };
    const out = service.stampTelegramOutputs(graph, "tg1") as { nodes: { id: string; config: Record<string, unknown> }[] };
    const byId = Object.fromEntries(out.nodes.map((n) => [n.id, n.config]));
    expect(byId["n1"]).toMatchObject({ connectionId: "tg1" });
    expect(byId["n2"]).not.toHaveProperty("connectionId");
  });

  it("return the graph unchanged when it cannot be parsed", () => {
    const graph = { not: "a flow" };
    expect(service.stampTelegramOutputs(graph, "tg1")).toBe(graph);
  });
});

describe("createTelegramService", () => {
  it("throws 400 when the token is invalid", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false }), { status: 200 })),
    );
    await expect(
      service.createTelegramService(db, env(), user, { name: "bot", botToken: "bad" }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("creates connection + two secrets and returns a configured view", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, result: { id: 42, username: "my_bot", first_name: "My Bot" } }), { status: 200 }),
      ),
    );
    repo.createTelegramConnection.mockResolvedValue(
      conn({ config: { bot: { id: 42, username: "my_bot", name: "My Bot" }, instanceId: null, agentId: null } }),
    );
    repo.getTelegramConnection.mockResolvedValue(null);
    const view = await service.createTelegramService(db, env(), user, { name: "bot", botToken: "tok:abc" });
    expect(repo.createTelegramConnection).toHaveBeenCalledWith(db, expect.objectContaining({ type: "telegram", ownerId: "u1" }));
    expect(secrets.createSecretService).toHaveBeenCalledTimes(2);
    expect(secrets.createSecretService.mock.calls.map((c) => c[2].name).sort()).toEqual(["botToken", "webhookSecret"]);
    // no TELEGRAM_CONNECTOR binding → install skipped
    expect(view.status).toBe("configured");
    expect(view.bot.username).toBe("my_bot");
    expect(view.webhookUrl).toBe("https://telegram.flenq.com/webhooks/tg1");
  });

  it("links to a flow when agentId is provided", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, result: { id: 1, username: "b", first_name: "B" } }), { status: 200 }),
      ),
    );
    repo.getTelegramConnection.mockResolvedValue(conn({ id: "tg1", config: { bot: { id: 1, username: "b", name: "B" }, instanceId: null, agentId: null } }));
    agents.getAgent.mockResolvedValue({ id: "a1", ownerId: "u1", flowGraph: { nodes: [], edges: [] } });
    instances.createInstanceService.mockResolvedValue({ id: "flow-a1" });
    repo.updateTelegramConnection.mockResolvedValue(
      conn({ config: { bot: { id: 1, username: "b", name: "B" }, instanceId: "flow-a1", agentId: "a1" } }),
    );
    const view = await service.createTelegramService(db, env(), user, { name: "bot", botToken: "tok", agentId: "a1" });
    expect(instances.createInstanceService).toHaveBeenCalledWith(
      db,
      expect.anything(),
      user,
      expect.objectContaining({ agentId: "a1", mode: "resume_or_create", channel: "telegram" }),
    );
    expect(view.status).toBe("connected");
    expect(view.linked).toMatchObject({ agentId: "a1", instanceId: "flow-a1" });
  });
});

describe("connectTelegramService", () => {
  it("throws 404 when the connection is not found", async () => {
    repo.getTelegramConnection.mockResolvedValue(null);
    await expect(service.connectTelegramService(db, env(), user, "nx", { agentId: "a1" })).rejects.toMatchObject({ status: 404 });
  });

  it("throws 404 when the agent is not owned by the user", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn());
    agents.getAgent.mockResolvedValue({ id: "a1", ownerId: "someone-else", flowGraph: { nodes: [], edges: [] } });
    await expect(service.connectTelegramService(db, env(), user, "tg1", { agentId: "a1" })).rejects.toMatchObject({ status: 404 });
    expect(instances.createInstanceService).not.toHaveBeenCalled();
  });

  it("deploys the stamped graph and records the instance id", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn());
    agents.getAgent.mockResolvedValue({
      id: "a1",
      ownerId: "u1",
      flowGraph: { nodes: [{ id: "o", type: "chat_output", position: { x: 0, y: 0 }, config: {} }], edges: [] },
    });
    instances.createInstanceService.mockResolvedValue({ id: "flow-a1" });
    repo.updateTelegramConnection.mockResolvedValue(
      conn({ config: { bot: { id: 42, username: "my_bot", name: "My Bot" }, instanceId: "flow-a1", agentId: "a1" } }),
    );
    const view = await service.connectTelegramService(db, env(), user, "tg1", { agentId: "a1" });
    const graphArg = instances.createInstanceService.mock.calls[0][3].flowGraph;
    expect((graphArg.nodes[0].config as { connectionId?: string }).connectionId).toBe("tg1");
    expect(repo.updateTelegramConnection).toHaveBeenCalledWith(db, "u1", "tg1", expect.objectContaining({ config: expect.objectContaining({ instanceId: "flow-a1" }) }));
    expect(view.status).toBe("connected");
  });
});

describe("installWebhookService / testTelegramService", () => {
  it("proxies install-webhook through the connector binding", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn());
    const connectorFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, url: "u" }), { status: 200 }));
    await service.installWebhookService(db, env({ TELEGRAM_CONNECTOR: { fetch: connectorFetch } as never }), user, "tg1");
    expect(connectorFetch).toHaveBeenCalledWith(
      "https://connector-telegram/install-webhook",
      expect.objectContaining({ method: "POST", headers: expect.objectContaining({ "x-flenq-internal-token": "" }) }),
    );
  });

  it("proxies test with a normalized tg: session id", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn());
    const connectorFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, dispatched: 1 }), { status: 200 }));
    await service.testTelegramService(db, env({ TELEGRAM_CONNECTOR: { fetch: connectorFetch } as never }), user, "tg1", {
      chat: { sessionId: "42" },
      text: "hi",
    });
    const [url, init] = connectorFetch.mock.calls[0];
    expect(url).toBe("https://connector-telegram/test");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body).toMatchObject({ connectionId: "tg1", chat: { sessionId: "tg:42" }, text: "hi" });
  });

  it("proxies webhook-status through the connector binding", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn());
    const connectorFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, info: { url: "u", pending_update_count: 2 } }), { status: 200 }));
    const view = (await service.webhookStatusService(db, env({ TELEGRAM_CONNECTOR: { fetch: connectorFetch } as never }), user, "tg1")) as Record<string, unknown>;
    const [url, init] = connectorFetch.mock.calls[0];
    expect(url).toBe("https://connector-telegram/webhook-status");
    expect((init as RequestInit).method).toBe("POST");
    expect(view).toMatchObject({ ok: true, info: { url: "u", pending_update_count: 2 } });
  });

  it("surfaces connector errors as HttpError", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn());
    const connectorFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "nope" }), { status: 502 }));
    await expect(
      service.installWebhookService(db, env({ TELEGRAM_CONNECTOR: { fetch: connectorFetch } as never }), user, "tg1"),
    ).rejects.toMatchObject({ status: 502 });
  });
});

describe("deleteTelegramService", () => {
  it("terminates the linked instance and removes the connection + secrets", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn({ config: { instanceId: "flow-a1", agentId: "a1" } }));
    instances.controlInstanceService.mockResolvedValue({});
    const res = await service.deleteTelegramService(db, env(), user, "tg1");
    expect(instances.controlInstanceService).toHaveBeenCalledWith(db, expect.anything(), user, "flow-a1", "terminate");
    expect(repo.deleteTelegramConnection).toHaveBeenCalledWith(db, "u1", "tg1");
    expect(res).toEqual({ ok: true });
  });

  it("deletes even when instance termination fails", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn({ config: { instanceId: "flow-a1", agentId: "a1" } }));
    instances.controlInstanceService.mockRejectedValue(new HttpError(403, "nope"));
    const res = await service.deleteTelegramService(db, env(), user, "tg1");
    expect(res).toEqual({ ok: true });
    expect(repo.deleteTelegramConnection).toHaveBeenCalled();
  });
});

describe("resolveTelegramConnectionService", () => {
  it("returns instance id + decrypted secrets for a known connection", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn({ config: { instanceId: "flow-a1", agentId: "a1" } }));
    secrets.resolveConnectionSecretValue.mockImplementation(async (_db, _o, _c, name) => (name === "botToken" ? "tok" : "shh"));
    const res = await service.resolveTelegramConnectionService(db, env(), "tg1");
    expect(res).toEqual({ instanceId: "flow-a1", botToken: "tok", webhookSecret: "shh" });
    expect(secrets.resolveConnectionSecretValue).toHaveBeenCalledTimes(2);
  });

  it("returns null for unknown connections", async () => {
    repo.getTelegramConnection.mockResolvedValue(null);
    expect(await service.resolveTelegramConnectionService(db, env(), "nx")).toBeNull();
  });

  it("returns null when secrets are missing", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn());
    secrets.resolveConnectionSecretValue.mockResolvedValue(null);
    expect(await service.resolveTelegramConnectionService(db, env(), "tg1")).toBeNull();
  });

  it("provisions a dedicated per-chat instance on first contact", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn({ config: { instanceId: "flow-a1", agentId: "a1" } }));
    secrets.resolveConnectionSecretValue.mockImplementation(async (_db, _o, _c, name) => (name === "botToken" ? "tok" : "shh"));
    instanceRepo.getInstance.mockResolvedValue(null);
    agents.getAgent.mockResolvedValue({ id: "a1", ownerId: "u1", flowGraph: { nodes: [], edges: [] } });
    const res = await service.resolveTelegramConnectionService(db, env(), "tg1", "tg:42");
    // deployInstanceId("a1", "tg:42") → `flow-a1-tg_42` (colon sanitized)
    expect(res?.instanceId).toBe("flow-a1-tg_42");
    expect(instanceRepo.getInstance).toHaveBeenCalledWith(db, "flow-a1-tg_42");
    expect(agents.getAgent).toHaveBeenCalledWith(db, "a1");
    expect(instances.createInstanceService).toHaveBeenCalledWith(
      db,
      expect.anything(),
      expect.objectContaining({ id: "u1", role: "developer" }),
      expect.objectContaining({ agentId: "a1", channel: "telegram", mode: "resume_or_create", sessionId: "tg:42" }),
    );
  });

  it("reuses an active per-chat instance without re-provisioning", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn({ config: { instanceId: "flow-a1", agentId: "a1" } }));
    secrets.resolveConnectionSecretValue.mockImplementation(async (_db, _o, _c, name) => (name === "botToken" ? "tok" : "shh"));
    instanceRepo.getInstance.mockResolvedValue({ id: "flow-a1-tg_42", active: true });
    const res = await service.resolveTelegramConnectionService(db, env(), "tg1", "tg:42");
    expect(res?.instanceId).toBe("flow-a1-tg_42");
    expect(instances.createInstanceService).not.toHaveBeenCalled();
    expect(agents.getAgent).not.toHaveBeenCalled();
  });

  it("normalizes a bare chat id to tg: scope", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn({ config: { instanceId: "flow-a1", agentId: "a1" } }));
    secrets.resolveConnectionSecretValue.mockImplementation(async (_db, _o, _c, name) => (name === "botToken" ? "tok" : "shh"));
    instanceRepo.getInstance.mockResolvedValue({ active: true });
    const res = await service.resolveTelegramConnectionService(db, env(), "tg1", "42");
    expect(res?.instanceId).toBe("flow-a1-tg_42");
    expect(instanceRepo.getInstance).toHaveBeenCalledWith(db, "flow-a1-tg_42");
  });

  it("uses the connection-level instance when no sessionId is given", async () => {
    repo.getTelegramConnection.mockResolvedValue(conn({ config: { instanceId: "flow-a1", agentId: "a1" } }));
    secrets.resolveConnectionSecretValue.mockImplementation(async (_db, _o, _c, name) => (name === "botToken" ? "tok" : "shh"));
    const res = await service.resolveTelegramConnectionService(db, env(), "tg1");
    expect(res?.instanceId).toBe("flow-a1");
    expect(instanceRepo.getInstance).not.toHaveBeenCalled();
    expect(instances.createInstanceService).not.toHaveBeenCalled();
  });
});