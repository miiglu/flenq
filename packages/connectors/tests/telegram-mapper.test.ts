import { describe, expect, it } from "vitest";
import {
  telegramCallbackToInbound,
  telegramInboundRelevance,
  telegramPendingMediaOf,
  telegramPollAnswerToInbound,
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
  it("distinguishes message / edited_message / callback_query / other", () => {
    expect(telegramUpdateKind({ update_id: 1, message: textMessage })).toBe("message");
    expect(telegramUpdateKind({ update_id: 1, edited_message: textMessage })).toBe("edited_message");
    expect(telegramUpdateKind({ update_id: 1, callback_query: { id: "cb", from: textMessage.from } })).toBe("callback_query");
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

describe("telegramCallbackToInbound", () => {
  const ctx = { connectionId: "conn-1", instanceId: "inst-abc" };
  const callbackUpdate = {
    update_id: 900,
    callback_query: {
      id: "cb-1",
      from: { id: 1111, is_bot: false, first_name: "User", username: "user" },
      data: "yes",
      chat_instance: "ci-1",
      message: { message_id: 1000, date: 1441645532, chat: { id: 1111, type: "private" }, text: "Pick an option" },
    },
  };

  it("maps a button tap to a callback_query InboundEvent with structured payload", () => {
    const event = telegramCallbackToInbound(callbackUpdate, ctx);
    expect(event.event_id).toBe("tg:cb:900");
    expect(event.instance_id).toBe("inst-abc");
    expect(event.type).toBe("callback_query");
    expect(event.channel).toBe("telegram");
    expect(event.message?.session_id).toBe("tg:1111");
    expect(event.message?.text).toBe("yes");
    expect(event.payload).toMatchObject({
      callbackQueryId: "cb-1",
      data: "yes",
      messageRef: { chatId: 1111, messageId: 1000 },
      userId: 1111,
    });
  });

  it("keeps the tapped button data as message text for text-aware blocks", () => {
    const event = telegramCallbackToInbound(callbackUpdate, ctx);
    expect(event.message?.text).toBe("yes");
  });

  it("throws when the callback has no source chat (message removed)", () => {
    expect(() =>
      telegramCallbackToInbound({ update_id: 1, callback_query: { id: "c", from: { id: 1, is_bot: false, first_name: "U" }, data: "x" } }, ctx),
    ).toThrow(/no callback_query source chat/);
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

  it("holds a callback_query with data and a source chat", () => {
    const r = telegramInboundRelevance({
      update_id: 1,
      callback_query: {
        id: "cb-1",
        from: { id: 1111, is_bot: false, first_name: "User" },
        data: "yes",
        message: textMessage,
      },
    });
    expect(r.relevant).toBe(true);
    if (r.relevant) expect(r.kind).toBe("callback_query");
  });

  it("skips a callback_query whose message was removed (no source chat)", () => {
    const r = telegramInboundRelevance({
      update_id: 1,
      callback_query: { id: "cb-2", from: { id: 1111, is_bot: false, first_name: "User" }, data: "yes" },
    });
    expect(r).toEqual({ relevant: false, reason: "callback_query has no source chat (message removed)" });
  });
});
describe("telegramUpdateKind (Tier 2)", () => {
  it("distinguishes poll state refreshes from poll_answer votes", () => {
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
    expect(telegramUpdateKind({ update_id: 1, poll })).toBe("poll");
    expect(
      telegramUpdateKind({ update_id: 1, poll_answer: { poll_id: "p-1", option_ids: [0], user: textMessage.from } }),
    ).toBe("poll_answer");
  });
});

describe("telegramPollAnswerToInbound", () => {
  const ctx = { connectionId: "conn-1", instanceId: "inst-abc" };
  const answer = { poll_id: "p-1", user: { id: 1111, is_bot: false, first_name: "User" }, option_ids: [0, 2] };

  it("maps a vote to a poll_answer event keyed to the voter session", () => {
    const event = telegramPollAnswerToInbound({ update_id: 500, poll_answer: answer }, ctx);
    expect(event.type).toBe("poll_answer");
    expect(event.event_id).toBe("tg:pa:500");
    expect(event.instance_id).toBe("inst-abc");
    expect(event.channel).toBe("telegram");
    expect(event.message.session_id).toBe("tg:1111");
    expect(event.message.text).toBe("0,2");
    expect(event.payload).toEqual({ pollId: "p-1", optionIds: [0, 2], userId: 1111 });
  });

  it("prefers voter_chat for group votes (session + sender_name)", () => {
    const event = telegramPollAnswerToInbound(
      { update_id: 501, poll_answer: { ...answer, voter_chat: { id: -100123, type: "supergroup", title: "Team" } } },
      ctx,
    );
    expect(event.message.session_id).toBe("tg:-100123");
    expect(event.message.sender_name).toBe("Team");
    expect(event.payload).toMatchObject({ voterChatId: -100123, userId: 1111 });
  });

  it("throws when the answer carries no voter identity", () => {
    expect(() => telegramPollAnswerToInbound({ update_id: 502, poll_answer: { poll_id: "p", option_ids: [0] } }, ctx)).toThrow(
      /voter/,
    );
  });
});

describe("telegramInboundRelevance (Tier 2)", () => {
  const answer = { poll_id: "p-1", user: { id: 1111, is_bot: false, first_name: "User" }, option_ids: [0] };

  it("holds a poll_answer with a voter identity", () => {
    const r = telegramInboundRelevance({ update_id: 1, poll_answer: answer });
    expect(r.relevant).toBe(true);
    if (r.relevant) {
      expect(r.kind).toBe("poll_answer");
      expect(r.pollAnswer?.poll_id).toBe("p-1");
    }
  });

  it("skips a poll state refresh (results noise, not an event)", () => {
    const poll = {
      id: "p-1",
      question: "Q",
      options: [
        { text: "a", voter_count: 1 },
        { text: "b", voter_count: 0 },
      ],
      total_voter_count: 1,
      is_closed: true,
      is_anonymous: true,
      type: "regular",
      allows_multiple_answers: false,
    };
    expect(telegramInboundRelevance({ update_id: 1, poll })).toEqual({ relevant: false, reason: "poll state refresh" });
  });

  it("skips a poll_answer with no voter identity", () => {
    const r = telegramInboundRelevance({ update_id: 1, poll_answer: { poll_id: "p", option_ids: [0] } });
    expect(r).toEqual({ relevant: false, reason: "poll_answer has no voter identity" });
  });

  it("keeps a contact-only message relevant (no text/media needed)", () => {
    const r = telegramInboundRelevance({
      update_id: 1,
      message: {
        ...textMessage,
        text: undefined,
        contact: { phone_number: "+1555", first_name: "Ada", user_id: 1111 },
      },
    });
    expect(r.relevant).toBe(true);
  });

  it("keeps a location-only message relevant", () => {
    const r = telegramInboundRelevance({
      update_id: 1,
      message: { ...textMessage, text: undefined, location: { latitude: 51.5, longitude: -0.12 } },
    });
    expect(r.relevant).toBe(true);
  });
});

describe("telegramUpdateToInbound structured payloads (Tier 2)", () => {
  const ctx = { connectionId: "conn-1", instanceId: "inst-abc" };

  it("carries a contact card as a camelCase payload", () => {
    const event = telegramUpdateToInbound(
      {
        update_id: 20,
        message: {
          ...textMessage,
          text: undefined,
          contact: { phone_number: "+15551234567", first_name: "Ada", last_name: "Lovelace", user_id: 1111 },
        },
      },
      ctx,
    );
    expect(event.message.text).toBe("");
    expect(event.payload).toEqual({
      contact: { phoneNumber: "+15551234567", firstName: "Ada", lastName: "Lovelace", userId: 1111 },
    });
  });

  it("carries a venue as a camelCase payload", () => {
    const event = telegramUpdateToInbound(
      {
        update_id: 21,
        message: {
          ...textMessage,
          text: undefined,
          venue: {
            location: { latitude: 51.5, longitude: -0.12 },
            title: "Palace",
            address: "Westminster",
          },
        },
      },
      ctx,
    );
    expect(event.payload).toEqual({ venue: { latitude: 51.5, longitude: -0.12, title: "Palace", address: "Westminster" } });
  });

  it("carries a bare location as a camelCase payload", () => {
    const event = telegramUpdateToInbound(
      { update_id: 22, message: { ...textMessage, text: undefined, location: { latitude: 51.5, longitude: -0.12 } } },
      ctx,
    );
    expect(event.payload).toEqual({ location: { latitude: 51.5, longitude: -0.12 } });
  });

  it("stays payload-free on a plain text message", () => {
    const event = telegramUpdateToInbound({ update_id: 23, message: textMessage }, ctx);
    expect(event.payload).toBeUndefined();
  });
});
