import { describe, it, expect } from "vitest";
import { chatMessageToEvent } from "../src/durable/chat-inbound";

describe("chatMessageToEvent", () => {
  it("builds a message event with session and text", () => {
    const evt = chatMessageToEvent("sess-1", "hi there");
    expect(evt.type).toBe("message");
    expect(evt.instance_id).toBe("sess-1");
    expect(evt.channel).toBe("web-chat");
    expect(evt.message?.session_id).toBe("sess-1");
    expect(evt.message?.sender).toBe("User");
    expect(evt.message?.text).toBe("hi there");
  });

  it("carries inbound media on the message", () => {
    const evt = chatMessageToEvent("sess-1", "see this", [
      { kind: "image", url: "/media/media/s/p.png", key: "media/s/p.png", contentType: "image/png" },
    ]);
    expect(evt.message?.media).toHaveLength(1);
    expect(evt.message?.media![0]!.url).toBe("/media/media/s/p.png");
    expect(evt.message?.media![0]!.kind).toBe("image");
  });

  it("omits media when none provided", () => {
    const evt = chatMessageToEvent("sess-1", "hi");
    expect(evt.message?.media).toBeUndefined();
  });
});