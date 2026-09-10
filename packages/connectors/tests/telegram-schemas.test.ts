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
});