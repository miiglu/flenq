import { describe, expect, it, vi } from "vitest";
import { TelegramClient, TelegramHttpError, keyboardToReplyMarkup, telegramErrorFrom } from "../src/telegram/client";

type Call = { url: string; init?: RequestInit };

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fakeClient(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const client = new TelegramClient({
    token: "123:ABC",
    apiBase: "https://api.telegram.org",
    fetchFn: async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({ url, init });
      return handler(url, init);
    },
  });
  return { client, calls };
}

const botUser = { id: 1, is_bot: true, first_name: "MyFlowBot", username: "myflowbot" };
const resultMessage = { message_id: 5, date: 1441645532, chat: { id: 42, type: "private" }, text: "ok" };

describe("TelegramClient request plumbing", () => {
  it("GET-method-less POST to /bot<token>/getMe parses the bot User", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: botUser }));
    const me = await client.getMe();
    expect(me.username).toBe("myflowbot");
    expect(me.is_bot).toBe(true);
    expect(calls[0]?.url).toBe("https://api.telegram.org/bot123:ABC/getMe");
    expect(calls[0]?.init?.method).toBe("POST");
  });

  it("sendMessage posts chat_id/text/parse_mode as JSON", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: resultMessage }));
    const sent = await client.sendMessage(42, "hi", { parseMode: "HTML" });
    expect(sent.message_id).toBe(5);
    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body).toEqual({ chat_id: 42, text: "hi", parse_mode: "HTML" });
    expect(calls[0]?.url).toBe("https://api.telegram.org/bot123:ABC/sendMessage");
  });

  it("setWebhook sends url + secret_token and returns the boolean", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: true }));
    const ok = await client.setWebhook("https://telegram.flenq.com/webhooks/c1", {
      secretToken: "sec_123",
      maxConnections: 10,
    });
    expect(ok).toBe(true);
    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body).toMatchObject({ url: "https://telegram.flenq.com/webhooks/c1", secret_token: "sec_123", max_connections: 10 });
  });

  it("getFile returns the download path", async () => {
    const { client, calls } = fakeClient(() =>
      jsonResponse({ ok: true, result: { file_id: "f", file_unique_id: "fu", file_path: "docs/file.pdf" } }),
    );
    const file = await client.getFile("f");
    expect(file.file_path).toBe("docs/file.pdf");
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ file_id: "f" });
  });

  it("downloadFile hits the file endpoint and returns bytes + content type", async () => {
    const { client, calls } = fakeClient((url) => {
      expect(url).toBe("https://api.telegram.org/file/bot123:ABC/docs/file.pdf");
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "application/pdf" } });
    });
    const { data, contentType } = await client.downloadFile("docs/file.pdf");
    expect(new Uint8Array(data)).toEqual(new Uint8Array([1, 2, 3]));
    expect(contentType).toBe("application/pdf");
  });
});

describe("TelegramClient errors", () => {
  it("turns a 429 with retry_after into a rate-limited error", async () => {
    const { client } = fakeClient(() =>
      jsonResponse({ ok: false, error_code: 429, description: "Too Many Requests: retry after 3", parameters: { retry_after: 3 } }),
    );
    await expect(client.getMe()).rejects.toBeInstanceOf(TelegramHttpError);
    try {
      await client.getMe();
    } catch (err) {
      const e = err as TelegramHttpError;
      expect(e.isRateLimited).toBe(true);
      expect(e.retryAfterSeconds).toBe(3);
      expect(e.errorCode).toBe(429);
    }
  });

  it("preserves migrate_to_chat_id from parameters", () => {
    const err = telegramErrorFrom({ ok: false, error_code: 400, description: "chat migrated", parameters: { migrate_to_chat_id: 99999 } });
    expect(err.migrateToChatId).toBe(99999);
    expect(err.isRateLimited).toBe(false);
  });

  it("throws on a plain 400 with description", async () => {
    const { client } = fakeClient(() => jsonResponse({ ok: false, error_code: 400, description: "Bad Request: chat not found" }));
    await expect(client.getMe()).rejects.toThrow(/chat not found/);
  });
});

describe("TelegramClient media upload", () => {
  it("sendPhoto with a file_id sends JSON", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: resultMessage }));
    await client.sendPhoto(42, "photo-file-id", { caption: "nice" });
    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body).toMatchObject({ chat_id: 42, photo: "photo-file-id", caption: "nice" });
    expect(calls[0]?.url).toContain("/sendPhoto");
  });

  it("sendPhoto with a byte upload sends multipart FormData", async () => {
    const { client, calls } = fakeClient((url, init) => {
      if (url.includes("sendPhoto")) return jsonResponse({ ok: true, result: resultMessage });
      return jsonResponse({ ok: false, description: "unexpected call" });
    });
    await client.sendPhoto(42, { data: new Uint8Array([137, 80, 78, 71]), filename: "pic.png", contentType: "image/png" });
    const form = calls[0]?.init?.body;
    expect(form).toBeInstanceOf(FormData);
    const fd = form as FormData;
    expect(fd.get("chat_id")).toBe("42");
    const photo = fd.get("photo");
    expect(photo).toBeInstanceOf(Blob);
    expect((photo as Blob).size).toBe(4);
  });

  it("sendDocument uploads under the document part", async () => {
    const { client, calls } = fakeClient((url, init) => {
      if (url.includes("sendDocument")) return jsonResponse({ ok: true, result: resultMessage });
      return jsonResponse({ ok: false, description: "unexpected call" });
    });
    await client.sendDocument(42, { data: "pdf-bytes", filename: "r.pdf", contentType: "application/pdf" });
    const fd = calls[0]?.init?.body as FormData;
    expect(fd.get("document")).toBeInstanceOf(Blob);
    expect((fd.get("document") as Blob).size).toBe(9);
  });

  it("never invokes the fetch function as a method (workerd `Illegal invocation` guard)", async () => {
    // Cloudflare workerd implements platform `fetch` (and service-binding
    // `.fetch`) as methods that throw `Illegal invocation` when called with a
    // non-undefined `this` — e.g. `this.fetchFn(...)` inside a class. The client
    // must always call the fetcher detached so the receiver stays undefined.
    let receiverThis: unknown = "unset";
    const client = new TelegramClient({
      token: "123:ABC",
      fetchFn: function (url, init) {
        receiverThis = this;
        return jsonResponse({ ok: true, result: { message_id: 1, date: 1, chat: { id: 1, type: "private" }, text: "ok" } });
      },
    });
    await client.sendMessage(1, "hi");
    expect(receiverThis).toBeUndefined();
  });
});

describe("keyboardToReplyMarkup", () => {
  it("serializes an inline keyboard to inline_keyboard rows", () => {
    const markup = keyboardToReplyMarkup({
      inline: true,
      rows: [[{ text: "Yes", callback_data: "yes" }, { text: "Site", url: "https://example.com" }]],
    });
    expect(markup).toEqual({
      inline_keyboard: [[{ text: "Yes", callback_data: "yes" }, { text: "Site", url: "https://example.com" }]],
    });
  });

  it("serializes a reply keyboard with resize/one-time options", () => {
    const markup = keyboardToReplyMarkup({
      inline: false,
      rows: [[{ text: "A" }], [{ text: "B" }]],
      options: { resize: true, one_time: true },
    });
    expect(markup).toEqual({
      keyboard: [[{ text: "A" }], [{ text: "B" }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    });
  });

  it("serializes force-reply and remove modes", () => {
    expect(keyboardToReplyMarkup({ inline: false, rows: [[{ text: "x" }]], mode: "force" })).toEqual({ force_reply: true });
    expect(keyboardToReplyMarkup({ inline: false, rows: [[{ text: "x" }]], mode: "remove" })).toEqual({ remove_keyboard: true });
  });
});

describe("TelegramClient Tier 1 methods", () => {
  it("sendChatAction posts chat_id + action", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: true }));
    const ok = await client.sendChatAction(42, "typing");
    expect(ok).toBe(true);
    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body).toEqual({ chat_id: 42, action: "typing" });
    expect(calls[0]?.url).toContain("/sendChatAction");
  });

  it("answerCallbackQuery acks the tap id (empty ok for v1)", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: true }));
    await client.answerCallbackQuery("cb-9");
    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body).toEqual({ callback_query_id: "cb-9" });
    expect(calls[0]?.url).toContain("/answerCallbackQuery");
  });

  it("editMessageText posts chat_id + message_id + new text", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: resultMessage }));
    await client.editMessageText(42, 7, "Confirmed ✓", { parseMode: "HTML" });
    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body).toMatchObject({ chat_id: 42, message_id: 7, text: "Confirmed ✓", parse_mode: "HTML" });
    expect(calls[0]?.url).toContain("/editMessageText");
  });

  it("deleteMessage posts chat_id + message_id", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: true }));
    await client.deleteMessage(42, 7);
    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body).toEqual({ chat_id: 42, message_id: 7 });
    expect(calls[0]?.url).toContain("/deleteMessage");
  });

  it("sendVideo routes to sendVideo (native, not sendDocument)", async () => {
    const { client, calls } = fakeClient((url) => {
      if (url.includes("sendVideo")) return jsonResponse({ ok: true, result: resultMessage });
      return jsonResponse({ ok: false, description: "unexpected call" });
    });
    await client.sendVideo(42, { data: "bytes", filename: "v.mp4", contentType: "video/mp4" });
    expect(calls[0]?.url).toContain("/sendVideo");
    const fd = calls[0]?.init?.body as FormData;
    expect(fd.get("video")).toBeInstanceOf(Blob);
  });

  it("sendSticker / sendVideoNote / sendAnimation route to their native methods", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: resultMessage }));
    await client.sendSticker(42, "stick-file-id");
    await client.sendVideoNote(42, "vn-file-id");
    await client.sendAnimation(42, "anim-file-id");
    expect(calls.map((c) => c.url.split("/").pop())).toEqual(["sendSticker", "sendVideoNote", "sendAnimation"]);
  });
});

describe("TelegramClient update parse", () => {
  it("parses a raw webhook body via parseUpdate", () => {
    const client = new TelegramClient({ token: "t", fetchFn: vi.fn() });
    const parsed = client.parseUpdate(JSON.stringify({ update_id: 1, message: { message_id: 1, date: 1, chat: { id: 1, type: "private" }, text: "hi" } }));
    expect(parsed?.update_id).toBe(1);
    expect(client.parseUpdate("not json")).toBeNull();
    expect(client.parseUpdate("{}")).toBeNull();
  });
});
describe("TelegramClient Tier 2 methods", () => {
  it("sendPoll posts question/options with optional flags", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: resultMessage }));
    const sent = await client.sendPoll(42, "Lunch?", ["Pizza", "Sushi"], { isAnonymous: false, openPeriod: 300 });
    expect(sent.message_id).toBe(5);
    expect(calls[0]?.url).toBe("https://api.telegram.org/bot123:ABC/sendPoll");
    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body).toEqual({ chat_id: 42, question: "Lunch?", options: ["Pizza", "Sushi"], is_anonymous: false, open_period: 300 });
  });

  it("stopPoll posts chat_id + message_id and returns the final poll state", async () => {
    const poll = {
      id: "p-1",
      question: "Q",
      options: [
        { text: "a", voter_count: 1 },
        { text: "b", voter_count: 0 },
      ],
      total_voter_count: 1,
      is_closed: false,
      is_anonymous: true,
      type: "regular",
      allows_multiple_answers: false,
    };
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: poll }));
    const stopped = await client.stopPoll(42, 7);
    expect(stopped.id).toBe("p-1");
    expect(calls[0]?.url).toBe("https://api.telegram.org/bot123:ABC/stopPoll");
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ chat_id: 42, message_id: 7 });
  });

  it("sendMediaGroup with string refs posts one JSON body with typed items", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: [resultMessage] }));
    const msgs = await client.sendMediaGroup(42, [
      { type: "photo", media: "file-1", caption: "Album" },
      { type: "video", media: "file-2" },
    ]);
    expect(msgs).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.telegram.org/bot123:ABC/sendMediaGroup");
    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body.media).toEqual([
      { type: "photo", media: "file-1", caption: "Album" },
      { type: "video", media: "file-2" },
    ]);
  });

  it("sendMediaGroup with uploads posts multipart with attach:// refs", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: [resultMessage] }));
    await client.sendMediaGroup(42, [
      { type: "photo", media: { data: new Uint8Array([1]), filename: "a.png", contentType: "image/png" } },
      { type: "photo", media: { data: new Uint8Array([2]), filename: "b.png", contentType: "image/png" } },
    ]);
    const form = calls[0]?.init?.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    const media = JSON.parse(form.get("media") as string);
    expect(media[0]).toMatchObject({ type: "photo", media: "attach://f0" });
    expect(media[1]).toMatchObject({ type: "photo", media: "attach://f1" });
    expect(form.get("f0")).toBeInstanceOf(Blob);
    expect(form.get("f1")).toBeInstanceOf(Blob);
  });

  it("sendContact / sendLocation / sendVenue post their snake_case bodies", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: resultMessage }));
    await client.sendContact(42, "+15551234567", "Ada", { lastName: "Lovelace" });
    await client.sendLocation(42, 51.5, -0.12);
    await client.sendVenue(42, 51.5, -0.12, "Palace", "Westminster");
    expect(calls.map((c) => c.url.split("/").pop())).toEqual(["sendContact", "sendLocation", "sendVenue"]);
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({
      chat_id: 42,
      phone_number: "+15551234567",
      first_name: "Ada",
      last_name: "Lovelace",
    });
    expect(JSON.parse(calls[1]?.init?.body as string)).toEqual({ chat_id: 42, latitude: 51.5, longitude: -0.12 });
    expect(JSON.parse(calls[2]?.init?.body as string)).toEqual({
      chat_id: 42,
      latitude: 51.5,
      longitude: -0.12,
      title: "Palace",
      address: "Westminster",
    });
  });

  it("forwardMessage posts from_chat_id to the target chat", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: resultMessage }));
    await client.forwardMessage("@archive", 42, 7);
    expect(calls[0]?.url).toBe("https://api.telegram.org/bot123:ABC/forwardMessage");
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ chat_id: "@archive", from_chat_id: 42, message_id: 7 });
  });

  it("copyMessage returns the bare MessageId number (no Message object)", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: 4321 }));
    const copied = await client.copyMessage(99, 42, 7);
    expect(copied.message_id).toBe(4321);
    expect(calls[0]?.url).toBe("https://api.telegram.org/bot123:ABC/copyMessage");
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ chat_id: 99, from_chat_id: 42, message_id: 7 });
  });

  it("pinChatMessage / unpinChatMessage return booleans", async () => {
    const { client, calls } = fakeClient(() => jsonResponse({ ok: true, result: true }));
    expect(await client.pinChatMessage(42, 7)).toBe(true);
    expect(await client.unpinChatMessage(42, { messageId: 7 })).toBe(true);
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ chat_id: 42, message_id: 7 });
    expect(JSON.parse(calls[1]?.init?.body as string)).toEqual({ chat_id: 42, message_id: 7 });
  });
});
