import { describe, it, expect, vi, beforeEach } from "vitest";
import * as pageService from "../src/modules/chat/page.service";
import { HttpError } from "../src/lib/errors";
import type { ApiDb } from "../src/db/client";
import type { Env } from "../src/env";

const pageRepo = vi.hoisted(() => ({
  getPage: vi.fn(),
  listPages: vi.fn(),
  upsertPage: vi.fn(),
  updatePage: vi.fn(),
  listConversations: vi.fn(),
  getConversation: vi.fn(),
  createConversation: vi.fn(),
  updateConversationTitle: vi.fn(),
}));

vi.mock("../src/modules/chat/page.repo", () => pageRepo);

const instanceService = vi.hoisted(() => ({
  createInstanceService: vi.fn(),
}));

vi.mock("../src/modules/instances/instance.service", () => instanceService);

const agent = { id: "a1", ownerId: "u1", name: "x", flowGraph: { nodes: [] }, createdAt: "", updatedAt: "" };
const page = {
  id: "shophub",
  ownerId: "u1",
  agentId: "a1",
  instanceId: null as string | null,
  published: true,
  visibility: "public",
  domain: null as string | null,
  config: {} as Record<string, unknown>,
  createdAt: "",
  updatedAt: "",
};

function fakeDb(agentRows: unknown[]): ApiDb {
  return {
    select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve(agentRows) }) }) }),
  } as unknown as ApiDb;
}

function fakeEnv(): Env {
  return { DB: {} as never, SESSION_STATE: {} as never, ENGINE: {} as never, FLENQ_ENV: "test" };
}

const user = { id: "u1", role: "user" as const };

describe("page.service", () => {
  beforeEach(() => {
    for (const k of Object.keys(pageRepo)) (pageRepo as any)[k].mockReset();
    for (const k of Object.keys(instanceService)) (instanceService as any)[k].mockReset();
  });

  it("mint returns 404 when the page does not exist", async () => {
    pageRepo.getPage.mockResolvedValue(null);
    await expect(pageService.mintSessionService(fakeDb([agent]), fakeEnv(), "nope")).rejects.toMatchObject({ status: 404 });
  });

  it("mint refuses a draft page (attach ≠ live)", async () => {
    pageRepo.getPage.mockResolvedValue({ ...page, published: false });
    await expect(pageService.mintSessionService(fakeDb([agent]), fakeEnv(), "shophub")).rejects.toMatchObject({ status: 403 });
  });

  it("mint refuses a private page", async () => {
    pageRepo.getPage.mockResolvedValue({ ...page, visibility: "private" });
    await expect(pageService.mintSessionService(fakeDb([agent]), fakeEnv(), "shophub")).rejects.toMatchObject({ status: 403 });
  });

  it("mint provisions a per-visitor deploy instance and returns session id + chat path", async () => {
    pageRepo.getPage.mockResolvedValue({ ...page, config: { name: "ShopHub", greeting: "Hi 👋" } });
    instanceService.createInstanceService.mockResolvedValue({ id: "flow-a1-visitor1", agentId: "a1", ownerId: "u1" });
    const res = await pageService.mintSessionService(fakeDb([agent]), fakeEnv(), "shophub");
    expect(res.sessionId).toBe("flow-a1-visitor1");
    expect(res.chatPath).toBe("/chat/flow-a1-visitor1");
    expect(instanceService.createInstanceService).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), { id: "u1", role: "user" },
      expect.objectContaining({ agentId: "a1", sessionId: expect.any(String), mode: "resume_or_create" }),
    );
    expect((res.config as { name: string }).name).toBe("ShopHub");
  });

  it("publish deploys the parked base instance and flips the page live", async () => {
    pageRepo.getPage.mockResolvedValue({ ...page, published: false });
    instanceService.createInstanceService.mockResolvedValue({ id: "flow-a1", agentId: "a1", ownerId: "u1" });
    pageRepo.updatePage.mockResolvedValue({ ...page, published: true, instanceId: "flow-a1" });
    const res = await pageService.publishPageService(fakeDb([agent]), fakeEnv(), user, "shophub");
    expect(res).toMatchObject({ published: true, instanceId: "flow-a1" });
    expect(instanceService.createInstanceService).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), { id: "u1", role: "user" },
      expect.objectContaining({ agentId: "a1", mode: "resume_or_create" }),
    );
    const call = instanceService.createInstanceService.mock.calls[0][3];
    expect(call).not.toHaveProperty("sessionId");
    expect(pageRepo.updatePage).toHaveBeenCalledWith(expect.anything(), "shophub", { published: true, instanceId: "flow-a1" });
  });

  it("unpublish stops the page but keeps the attachment", async () => {
    pageRepo.getPage.mockResolvedValue({ ...page, instanceId: "flow-a1" });
    pageRepo.updatePage.mockResolvedValue({ ...page, published: false, instanceId: "flow-a1" });
    const res = await pageService.unpublishPageService(fakeDb([agent]), fakeEnv(), user, "shophub");
    expect(res.published).toBe(false);
    expect(pageRepo.updatePage).toHaveBeenCalledWith(expect.anything(), "shophub", { published: false });
  });

  it("upsert creates a new page as draft (never live)", async () => {
    pageRepo.getPage.mockResolvedValue(null);
    pageRepo.upsertPage.mockImplementation(async (_db: never, data: { id: string }) => ({ ...page, ...data }));
    const res = await pageService.upsertPageService(fakeDb([agent]), user, {
      id: "shophub", agentId: "a1", config: { name: "ShopHub", suggestedPrompts: ["Track my order"] },
    });
    expect(res.published).toBe(false);
    expect(pageRepo.upsertPage).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "shophub", published: false }));
  });

  it("saving (upsert) never flips an already-live page off", async () => {
    pageRepo.getPage.mockResolvedValue(page);
    pageRepo.upsertPage.mockImplementation(async (_db: never, data: { id: string }) => ({ ...page, ...data }));
    const res = await pageService.upsertPageService(fakeDb([agent]), user, { id: "shophub", agentId: "a1", config: { name: "Renamed" } });
    expect(res.published).toBe(true);
  });

  it("upsert rejects unknown agent", async () => {
    await expect(pageService.upsertPageService(fakeDb([]), user, { id: "x", agentId: "nope", config: {} })).rejects.toMatchObject({ status: 404 });
  });

  it("upsert rejects another user's agent", async () => {
    await expect(pageService.upsertPageService(fakeDb([{ ...agent, ownerId: "u2" }]), user, { id: "x", agentId: "a1", config: {} })).rejects.toMatchObject({ status: 403 });
  });

  it("upsert rejects invalid page id and invalid config", async () => {
    await expect(pageService.upsertPageService(fakeDb([agent]), user, { id: "bad id!", agentId: "a1", config: {} })).rejects.toMatchObject({ status: 400 });
    await expect(pageService.upsertPageService(fakeDb([agent]), user, { id: "ok", agentId: "a1", config: { name: 42 } })).rejects.toMatchObject({ status: 400 });
  });

  it("existing page cannot be saved over by a different user", async () => {
    pageRepo.getPage.mockResolvedValue({ ...page, ownerId: "u2" });
    await expect(
      pageService.upsertPageService(fakeDb([agent]), { id: "u1", role: "user" }, { id: "shophub", agentId: "a1", config: {} }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("getPublicPageService returns config + visibility without internals", async () => {
    pageRepo.getPage.mockResolvedValue({ ...page, config: { name: "ShopHub", greeting: "hi", suggestedPrompts: ["a", "b"] } });
    const res = await pageService.getPublicPageService(fakeDb([agent]), "shophub");
    expect(res).toMatchObject({ id: "shophub", name: "ShopHub", published: true, visibility: "public" });
    expect(res.suggestedPrompts).toEqual(["a", "b"]);
  });

  it("createConversation refuses a draft or private page (attach ≠ live)", async () => {
    pageRepo.getPage.mockResolvedValue({ ...page, published: false });
    await expect(pageService.createConversationService(fakeDb([agent]), fakeEnv(), "shophub", "visitor1")).rejects.toMatchObject({ status: 403 });
    pageRepo.getPage.mockResolvedValue({ ...page, visibility: "private" });
    await expect(pageService.createConversationService(fakeDb([agent]), fakeEnv(), "shophub", "visitor1")).rejects.toMatchObject({ status: 403 });
  });

  it("createConversation provisions a per-conversation deploy instance and returns sessionId", async () => {
    pageRepo.getPage.mockResolvedValue(page);
    instanceService.createInstanceService.mockResolvedValue({ id: "flow-a1-conv-1", agentId: "a1", ownerId: "u1" });
    pageRepo.createConversation.mockImplementation(async (_db: never, _pageId: string, _v: string, id: string) => ({
      id, pageId: "shophub", visitorId: "visitor1", title: null as string | null, createdAt: "t1", updatedAt: "t1",
    }));
    const res = await pageService.createConversationService(fakeDb([agent]), fakeEnv(), "shophub", "visitor1");
    expect(res.sessionId).toBe("flow-a1-conv-1");
    const instCall = instanceService.createInstanceService.mock.calls[0][3] as { sessionId: string };
    expect(instCall.sessionId).toEqual(expect.any(String));
    expect(pageRepo.createConversation).toHaveBeenCalledWith(expect.anything(), "shophub", "visitor1", instCall.sessionId);
    expect(res.conversation.id).toBe(instCall.sessionId);
  });

  it("listConversations returns the visitor thread list newest-first", async () => {
    pageRepo.getPage.mockResolvedValue(page);
    pageRepo.listConversations.mockResolvedValue([
      { id: "c2", pageId: "shophub", visitorId: "v", title: "Track order", createdAt: "t2", updatedAt: "t2" },
      { id: "c1", pageId: "shophub", visitorId: "v", title: null, createdAt: "t1", updatedAt: "t1" },
    ]);
    const res = await pageService.listConversationsService(fakeDb([agent]), fakeEnv(), "shophub", "v");
    expect(res).toHaveLength(2);
    expect(res[0]).toEqual({ id: "c2", title: "Track order", createdAt: "t2", updatedAt: "t2", sessionId: expect.stringContaining("c2") });
    expect(res[1].title).toBeNull();
  });

  it("listConversations fills an untitled thread via the engine AI headline (spec §4.3)", async () => {
    pageRepo.getPage.mockResolvedValue(page);
    pageRepo.listConversations.mockResolvedValue([
      { id: "c1", pageId: "shophub", visitorId: "v", title: null, createdAt: "t1", updatedAt: "t1" },
    ]);
    pageRepo.updateConversationTitle.mockResolvedValue({} as never);
    const env = {
      ...fakeEnv(),
      INTERNAL_TOKEN: "dev-flenq-internal-token",
      ENGINE: {
        fetch: vi.fn(async (req: Request) => {
          if (req.url.includes("/internal/chat-title")) {
            expect(req.headers.get("x-flenq-internal-token")).toBe("dev-flenq-internal-token");
            return new Response(JSON.stringify({ title: "track my order" }), { status: 200 });
          }
          return new Response(JSON.stringify([
            { role: "user", text: "Track my order please", ts: 1 },
            { role: "assistant", text: "On it!", ts: 2 },
          ]), { status: 200 });
        }),
      },
    } as unknown as Env;
    const res = await pageService.listConversationsService(fakeDb([agent]), env, "shophub", "v");
    expect(res[0].title).toBe("track my order");
    expect(pageRepo.updateConversationTitle).toHaveBeenCalledWith(expect.anything(), "c1", "track my order");
  });

  it("listConversations falls back to the first-message title when the AI label is unavailable", async () => {
    pageRepo.getPage.mockResolvedValue(page);
    pageRepo.listConversations.mockResolvedValue([
      { id: "c1", pageId: "shophub", visitorId: "v", title: null, createdAt: "t1", updatedAt: "t1" },
    ]);
    pageRepo.updateConversationTitle.mockResolvedValue({} as never);
    const env = {
      ...fakeEnv(),
      INTERNAL_TOKEN: "dev-flenq-internal-token",
      ENGINE: {
        fetch: vi.fn(async (req: Request) => {
          if (req.url.includes("/internal/chat-title")) return new Response(JSON.stringify({ title: null }), { status: 200 });
          return new Response(JSON.stringify([{ role: "user", text: " Track my order please " }]), { status: 200 });
        }),
      },
    } as unknown as Env;
    const res = await pageService.listConversationsService(fakeDb([agent]), env, "shophub", "v");
    expect(res[0].title).toBe("Track my order please");
    expect(pageRepo.updateConversationTitle).toHaveBeenCalledWith(expect.anything(), "c1", "Track my order please");
  });

  it("listConversations keeps 'New chat' when the engine history is unreachable or empty", async () => {
    pageRepo.getPage.mockResolvedValue(page);
    pageRepo.listConversations.mockResolvedValue([
      { id: "c1", pageId: "shophub", visitorId: "v", title: null, createdAt: "t1", updatedAt: "t1" },
    ]);
    const env = {
      ...fakeEnv(),
      ENGINE: { fetch: vi.fn().mockRejectedValue(new Error("engine down")) },
    } as unknown as Env;
    const res = await pageService.listConversationsService(fakeDb([agent]), env, "shophub", "v");
    expect(res[0].title).toBeNull();
    expect(pageRepo.updateConversationTitle).not.toHaveBeenCalled();
  });

  it("listConversations refuses draft/private pages", async () => {
    pageRepo.getPage.mockResolvedValue({ ...page, published: false });
    await expect(pageService.listConversationsService(fakeDb([agent]), fakeEnv(), "shophub", "v")).rejects.toMatchObject({ status: 403 });
  });

  describe("deriveConversationTitle", () => {
    it("uses the first user message as the deterministic title", () => {
      expect(pageService.deriveConversationTitle([
        { role: "assistant", text: "Hi! How can I help?" },
        { role: "user", text: "  I want to\n know my balance  right now " },
      ])).toBe("I want to know my balance right now");
    });
    it("truncates long titles", () => {
      const title = pageService.deriveConversationTitle([{ role: "user", text: "x".repeat(80) }]);
      expect(title).toHaveLength(61);
      expect(title?.endsWith("…")).toBe(true);
    });
    it("returns null without a user message", () => {
      expect(pageService.deriveConversationTitle([])).toBeNull();
      expect(pageService.deriveConversationTitle([{ role: "assistant", text: "hi" }, { role: "user", text: "   " }])).toBeNull();
    });
  });

  it("listPages returns only the owner's pages with deploy-relevant fields", async () => {
    pageRepo.listPages.mockResolvedValue([
      { ...page, config: { name: "ShopHub" } },
      { ...page, id: "other", ownerId: "u2" },
    ]);
    const res = await pageService.listPagesService(fakeDb([agent]), user);
    expect(res).toHaveLength(2);
    expect(res[0]).toMatchObject({ id: "shophub", agentId: "a1", published: true, instanceId: null, name: "ShopHub" });
    expect(res[0]).not.toHaveProperty("ownerId");
    expect(pageRepo.listPages).toHaveBeenCalledWith(expect.anything(), "u1");
  });
});