import { describe, expect, it } from "vitest";
import {
  TelegramMessage,
  TelegramParseMode,
  TelegramSendRequest,
  TelegramUpdate,
} from "../src/telegram/schemas";

const textMessage = {
  message_id: 1000,
  date: 1441645532,
  chat: { id: 1111, type: "private", username: "user", first_name: "User" },
  from: { id: 1111, is_bot: false, first_name: "User", username: "user" },
  text: "Hello",
};

describe("TelegramUpdate", () => {
  it("parses a text message payload", () => {
    const update = TelegramUpdate.parse({ update_id: 10000, message: textMessage });
    expect(update.update_id).toBe(10000);
    expect(update.message?.chat.id).toBe(1111);
    expect(update.message?.text).toBe("Hello");
  });

  it("parses an edited_message payload", () => {
    const update = TelegramUpdate.parse({ update_id: 10001, edited_message: textMessage });
    expect(update.message).toBeUndefined();
    expect(update.edited_message?.message_id).toBe(1000);
  });

  it("parses a callback_query payload (inline button tap)", () => {
    const update = TelegramUpdate.parse({
      update_id: 10006,
      callback_query: {
        id: "cb-1",
        from: { id: 1111, is_bot: false, first_name: "User" },
        data: "yes",
        chat_instance: "ci-1",
        message: textMessage,
      },
    });
    expect(update.callback_query?.data).toBe("yes");
    expect(update.callback_query?.message?.chat.id).toBe(1111);
    expect(update.message).toBeUndefined();
  });

  it("passes through unknown/forward-compat fields without breaking", () => {
    const update = TelegramUpdate.parse({
      update_id: 10002,
      message: { ...textMessage, my_chat_member: { date: 1 } },
    } as never);
    expect(update.update_id).toBe(10002);
  });

  it("parses photo / voice / document messages", () => {
    const photo = TelegramUpdate.parse({
      update_id: 10003,
      message: {
        ...textMessage,
        photo: [
          { file_id: "small", file_unique_id: "s", width: 100, height: 100, file_size: 1000 },
          { file_id: "large", file_unique_id: "l", width: 1000, height: 1000, file_size: 90000 },
        ],
        caption: "a caption",
      },
    });
    expect(photo.message?.photo).toHaveLength(2);
    expect(photo.message?.caption).toBe("a caption");

    const voice = TelegramUpdate.parse({
      update_id: 10004,
      message: { ...textMessage, voice: { file_id: "v1", file_unique_id: "vu", duration: 2, mime_type: "audio/ogg" } },
    });
    expect(voice.message?.voice?.mime_type).toBe("audio/ogg");

    const doc = TelegramUpdate.parse({
      update_id: 10005,
      message: {
        ...textMessage,
        document: { file_id: "d1", file_unique_id: "du", file_name: "r.pdf", mime_type: "application/pdf" },
      },
    });
    expect(doc.message?.document?.file_name).toBe("r.pdf");
  });

  it("rejects a payload with no update_id", () => {
    expect(() => TelegramUpdate.parse({ message: textMessage } as never)).toThrow();
  });

  it("rejects a message with no chat", () => {
    expect(() => TelegramMessage.parse({ message_id: 1, date: 1 } as never)).toThrow();
  });
});

describe("TelegramParseMode", () => {
  it("accepts only the three documented modes", () => {
    expect(TelegramParseMode.parse("HTML")).toBe("HTML");
    expect(TelegramParseMode.parse("MarkdownV2")).toBe("MarkdownV2");
    expect(TelegramParseMode.parse("Markdown")).toBe("Markdown");
    expect(() => TelegramParseMode.parse("markdown")).toThrow();
  });
});

describe("TelegramSendRequest", () => {
  it("parses the engine /send contract", () => {
    const body = TelegramSendRequest.parse({
      chat: { connectionId: "conn-1", sessionId: "tg:42" },
      message: { text: "hi", parseMode: "HTML" },
    });
    expect(body.chat.sessionId).toBe("tg:42");
    expect(body.message.text).toBe("hi");
    expect(body.message.parseMode).toBe("HTML");
  });

  it("defaults an empty text", () => {
    const body = TelegramSendRequest.parse({ chat: { connectionId: "c", sessionId: "s" }, message: {} });
    expect(body.message.text).toBe("");
  });

  it("rejects an unknown parseMode", () => {
    expect(() =>
      TelegramSendRequest.parse({ chat: { connectionId: "c", sessionId: "s" }, message: { parseMode: "TEXT" } }),
    ).toThrow();
  });

  it("accepts keyboard / action / edit / delete on /send (Tier 1)", () => {
    const body = TelegramSendRequest.parse({
      chat: { connectionId: "c", sessionId: "tg:42" },
      message: {
        text: "Pick one",
        keyboard: { inline: true, rows: [[{ text: "Yes", callback_data: "yes" }]] },
        action: { type: "typing" },
      },
    });
    expect(body.message.keyboard?.inline).toBe(true);
    expect(body.message.action?.type).toBe("typing");

    const edit = TelegramSendRequest.parse({
      chat: { connectionId: "c", sessionId: "tg:42" },
      message: { text: "Confirmed ✓", edit: { messageId: 7 } },
    });
    expect(edit.message.edit?.messageId).toBe(7);

    const del = TelegramSendRequest.parse({
      chat: { connectionId: "c", sessionId: "tg:42" },
      message: { delete: true, edit: { messageId: 7 } },
    });
    expect(del.message.delete).toBe(true);
  });

  it("accepts an empty inline keyboard (rows: [] strips buttons on edit)", () => {
    const body = TelegramSendRequest.parse({
      chat: { connectionId: "c", sessionId: "tg:42" },
      message: {
        text: "Done",
        edit: { messageId: 7 },
        keyboard: { inline: true, rows: [] },
      },
    });
    expect(body.message.keyboard?.inline).toBe(true);
    expect(body.message.keyboard?.rows).toEqual([]);
  });

  it("still requires rows on a reply keyboard (markup mode)", () => {
    expect(() =>
      TelegramSendRequest.parse({
        chat: { connectionId: "c", sessionId: "tg:42" },
        message: { text: "x", keyboard: { inline: false, rows: [] } },
      }),
    ).toThrow();
  });

  it("accepts correlationId (the engine's outbox receipt handle)", () => {
    const body = TelegramSendRequest.parse({
      correlationId: "uuid-send-1",
      chat: { connectionId: "c", sessionId: "tg:42" },
      message: { text: "hi" },
    });
    expect(body.correlationId).toBe("uuid-send-1");
  });

  it("fails fast on an oversized keyboard (>100 buttons)", () => {
    const rows = Array.from({ length: 101 }, () => [{ text: "x", callback_data: `b${101}` }]);
    const res = TelegramSendRequest.safeParse({
      chat: { connectionId: "c", sessionId: "tg:42" },
      message: { text: "x", keyboard: { inline: true, rows } },
    });
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.issues[0]?.message).toContain("100-button");
  });

  it("fails fast on a callback_data over 64 bytes", () => {
    const res = TelegramSendRequest.safeParse({
      chat: { connectionId: "c", sessionId: "tg:42" },
      message: { text: "x", keyboard: { inline: true, rows: [[{ text: "Yes", callback_data: "a".repeat(65) }]] } },
    });
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.issues[0]?.message).toContain("callback_data");
  });

  it("fails fast on button text over the provider limits (64 inline / 128 reply)", () => {
    const inline = TelegramSendRequest.safeParse({
      chat: { connectionId: "c", sessionId: "tg:42" },
      message: { text: "x", keyboard: { inline: true, rows: [[{ text: "b".repeat(65), callback_data: "y" }]] } },
    });
    expect(inline.success).toBe(false);
    if (!inline.success) expect(inline.error.issues[0]?.message).toContain("1–64");

    const reply = TelegramSendRequest.safeParse({
      chat: { connectionId: "c", sessionId: "tg:42" },
      message: { text: "x", keyboard: { inline: false, rows: [[{ text: "r".repeat(129) }]] } },
    });
    expect(reply.success).toBe(false);
    if (!reply.success) expect(reply.error.issues[0]?.message).toContain("1–128");
  });

  it("keeps valid keyboards at the margins parseable", () => {
    const body = TelegramSendRequest.parse({
      chat: { connectionId: "c", sessionId: "tg:42" },
      message: {
        text: "x",
        keyboard: {
          inline: true,
          rows: [[{ text: "b".repeat(64), callback_data: "y" }]],
        },
      },
    });
    expect(body.message.keyboard?.inline).toBe(true);
  });
});
describe("TelegramUpdate Tier 2", () => {
  it("parses a poll_answer vote (user / voter_chat / option_ids)", () => {
    const update = TelegramUpdate.parse({
      update_id: 10010,
      poll_answer: {
        poll_id: "p-1",
        user: { id: 1111, is_bot: false, first_name: "User" },
        option_ids: [0, 2],
      },
    });
    expect(update.poll_answer?.poll_id).toBe("p-1");
    expect(update.poll_answer?.option_ids).toEqual([0, 2]);
    expect(update.message).toBeUndefined();
  });

  it("parses a poll state refresh (results)", () => {
    const update = TelegramUpdate.parse({
      update_id: 10011,
      poll: {
        id: "p-1",
        question: "Q",
        options: [
          { text: "a", voter_count: 3 },
          { text: "b", voter_count: 1 },
        ],
        total_voter_count: 4,
        is_closed: true,
        is_anonymous: false,
        type: "regular",
        allows_multiple_answers: false,
      },
    });
    expect(update.poll?.is_closed).toBe(true);
    expect(update.poll?.total_voter_count).toBe(4);
  });

  it("parses contact / location / venue on a message", () => {
    const update = TelegramUpdate.parse({
      update_id: 10012,
      message: {
        ...textMessage,
        text: undefined,
        contact: { phone_number: "+1555", first_name: "Ada" },
      },
    });
    expect(update.message?.contact?.phone_number).toBe("+1555");

    const geo = TelegramUpdate.parse({
      update_id: 10013,
      message: { ...textMessage, text: undefined, location: { latitude: 51.5, longitude: -0.12 } },
    });
    expect(geo.message?.location?.latitude).toBe(51.5);

    const place = TelegramUpdate.parse({
      update_id: 10014,
      message: {
        ...textMessage,
        text: undefined,
        venue: { location: { latitude: 51.5, longitude: -0.12 }, title: "Palace", address: "Westminster" },
      },
    });
    expect(place.message?.venue?.title).toBe("Palace");
  });
});

describe("TelegramSendRequest Tier 2", () => {
  const chat = { connectionId: "c1", sessionId: "tg:42" };

  it("accepts poll / contact / location / venue configs on /send", () => {
    const parsed = TelegramSendRequest.parse({
      chat,
      message: {
        text: "",
        poll: { question: "Lunch?", options: ["Pizza", "Sushi"], isAnonymous: false, openPeriod: 300 },
        contact: { phoneNumber: "+1555", firstName: "Ada" },
        location: { latitude: 51.5, longitude: -0.12, livePeriod: 300 },
        venue: { latitude: 51.5, longitude: -0.12, title: "Palace", address: "Westminster" },
      },
    });
    expect(parsed.message.poll).toMatchObject({ question: "Lunch?", options: ["Pizza", "Sushi"] });
    expect(parsed.message.contact?.firstName).toBe("Ada");
    expect(parsed.message.location?.latitude).toBe(51.5);
    expect(parsed.message.venue?.title).toBe("Palace");
  });

  it("accepts pin / forwardTo / replyTo / mediaGroup on /send", () => {
    const parsed = TelegramSendRequest.parse({
      chat,
      message: { text: "hi", pin: true, forwardTo: "@archive", replyTo: 55, mediaGroup: true },
    });
    expect(parsed.message.pin).toBe(true);
    expect(parsed.message.forwardTo).toBe("@archive");
    expect(parsed.message.replyTo).toBe(55);
    expect(parsed.message.mediaGroup).toBe(true);
  });

  it("rejects a poll with fewer than 2 options", () => {
    expect(() =>
      TelegramSendRequest.parse({ chat, message: { text: "", poll: { question: "Q", options: ["only"] } } }),
    ).toThrow();
  });

  it("rejects out-of-range geo coordinates", () => {
    expect(() =>
      TelegramSendRequest.parse({ chat, message: { text: "", location: { latitude: 91, longitude: 0 } } }),
    ).toThrow();
    expect(() =>
      TelegramSendRequest.parse({ chat, message: { text: "", location: { latitude: 0, longitude: -181 } } }),
    ).toThrow();
  });
});
