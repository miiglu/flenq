import { describe, expect, it } from "vitest";
import {
  telegramInboundRelevance,
  telegramPendingMediaOf,
  telegramSessionId,
  telegramUpdateKind,
  telegramUpdateToInbound,
} from "../src/telegram/mapper";

const textMessage = {
  message_id: 1000,
  date: 1441645532,
  chat: { id: 1111, type: "private", username: "user", first_name: "User" },
  from: { id: 1111, is_bot: false, first_name: "User", username: "user" },
  text: "Hello",
};

describe("telegramUpdateKind", () => {
  it("distinguishes message / edited_message / other", () => {
    expect(telegramUpdateKind({ update_id: 1, message: textMessage })).toBe("message");
    expect(telegramUpdateKind({ update_id: 1, edited_message: textMessage })).toBe("edited_message");
    expect(telegramUpdateKind({ update_id: 1 })).toBe("other");
    expect(telegramUpdateKind({ update_id: 1, channel_post: {} } as never)).toBe("other");
  });
});

describe("telegramSessionId", () => {
  it("serializes large chat ids as strings (52-bit safe)", () => {
    expect(telegramSessionId({ id: 12345678901234 })).toBe("tg:12345678901234");
    expect(telegramSessionId({ id: 42 })).toBe("tg:42");
  });
});

describe("telegramUpdateToInbound", () => {
  const ctx = { connectionId: "conn-1", instanceId: "inst-abc" };

  it("maps a text message to a normalized InboundEvent", () => {
    const event = telegramUpdateToInbound({ update_id: 10000, message: textMessage }, ctx);
    expect(event.event_id).toBe("tg:10000");
    expect(event.instance_id).toBe("inst-abc");
    expect(event.type).toBe("message");
    expect(event.channel).toBe("telegram");
    expect(event.message?.session_id).toBe("tg:1111");
    expect(event.message?.sender).toBe("User");
    expect(event.message?.text).toBe("Hello");
    expect(event.message?.channel).toBe("telegram");
    expect(event.message?.media).toBeUndefined();
  });

  it("uses the caption as text on a media message and attaches resolved media", () => {
    const { text: _text, ...mediaMessage } = textMessage;
    const event = telegramUpdateToInbound(
      {
        update_id: 10001,
        message: {
          ...mediaMessage,
          photo: [{ file_id: "p1", file_unique_id: "pu", width: 10, height: 10 }],
          caption: "look at this",
        },
      },
      {
        ...ctx,
        media: [{ kind: "image", url: "/media/tg/conn-1/p1.jpg", key: "tg/conn-1/p1.jpg", contentType: "image/jpeg" }],
      },
    );
    expect(event.message?.text).toBe("look at this");
    expect(event.message?.media).toHaveLength(1);
    expect(event.message?.media?.[0]?.kind).toBe("image");
  });

  it("maps an edited_message consistently (own unique update_id)", () => {
    const event = telegramUpdateToInbound({ update_id: 999, edited_message: { ...textMessage, text: "v2" } }, ctx);
    expect(event.event_id).toBe("tg:999");
    expect(event.message?.text).toBe("v2");
  });

  it("throws when the update carries no message", () => {
    expect(() => telegramUpdateToInbound({ update_id: 1 } as never, ctx)).toThrow(/no message/);
  });
});

describe("telegramPendingMediaOf", () => {
  it("picks the largest photo and marks it an image", () => {
    const media = telegramPendingMediaOf({
      message_id: 1,
      date: 1,
      chat: { id: 1, type: "private" },
      photo: [
        { file_id: "small", file_unique_id: "s", width: 100, height: 100, file_size: 1000 },
        { file_id: "big", file_unique_id: "b", width: 200, height: 200, file_size: 99000 },
      ],
    });
    expect(media).toHaveLength(1);
    expect(media[0]).toMatchObject({ kind: "image", fileId: "big", name: "photo.jpg", mimeType: "image/jpeg" });
  });

  it("maps a voice message", () => {
    const media = telegramPendingMediaOf({
      message_id: 1,
      date: 1,
      chat: { id: 1, type: "private" },
      voice: { file_id: "v1", file_unique_id: "vu", duration: 4 },
    });
    expect(media).toHaveLength(1);
    expect(media[0]).toMatchObject({ kind: "voice", fileId: "v1", name: "voice.ogg", mimeType: "audio/ogg" });
  });

  it("maps a document with kind inferred from mime/name", () => {
    const media = telegramPendingMediaOf({
      message_id: 1,
      date: 1,
      chat: { id: 1, type: "private" },
      document: { file_id: "d1", file_unique_id: "du", file_name: "report.pdf", mime_type: "application/pdf" },
    });
    expect(media[0]).toMatchObject({ kind: "file", fileId: "d1", name: "report.pdf", mimeType: "application/pdf" });
  });

  it("returns an image kind for an image sent as a document", () => {
    const media = telegramPendingMediaOf({
      message_id: 1,
      date: 1,
      chat: { id: 1, type: "private" },
      document: { file_id: "d2", file_unique_id: "du2", file_name: "x.png", mime_type: "image/png" },
    });
    expect(media[0]?.kind).toBe("image");
  });

  it("returns no pending media for a plain text message", () => {
    expect(telegramPendingMediaOf(textMessage)).toEqual([]);
  });
});

describe("telegramInboundRelevance", () => {
  it("holds a relevant text message", () => {
    const r = telegramInboundRelevance({ update_id: 1, message: textMessage });
    expect(r.relevant).toBe(true);
  });

  it("skips bot-sent messages", () => {
    const r = telegramInboundRelevance({
      update_id: 1,
      message: { ...textMessage, from: { id: 2, is_bot: true, first_name: "OtherBot" } },
    });
    expect(r).toEqual({ relevant: false, reason: "bot-sent message" });
  });

  it("skips updates that are not messages", () => {
    expect(telegramInboundRelevance({ update_id: 1 } as never)).toMatchObject({ relevant: false });
  });

  it("skips messages with neither text nor media", () => {
    const r = telegramInboundRelevance({ update_id: 1, message: { message_id: 1, date: 1, chat: { id: 1, type: "private" }, media_group_id: "g" } });
    expect(r.relevant).toBe(false);
  });

  it("keeps a media-only message relevant", () => {
    const r = telegramInboundRelevance({
      update_id: 1,
      message: { ...textMessage, text: undefined, voice: { file_id: "v", file_unique_id: "vu", duration: 1 } },
    });
    expect(r.relevant).toBe(true);
  });
});