import { describe, expect, it } from "vitest";
import { resolveRunInput } from "../src/workflow";

describe("resolveRunInput (InboundResume envelope shapes)", () => {
  it("keeps the queue consumer's full event envelope intact for callback_query", () => {
    const envelope = {
      event_id: "ev-1",
      type: "callback_query",
      channel: "telegram",
      message: { session_id: "tg:5999874045", text: "Review booking" },
      payload: { callbackQueryId: "7322518730625023369", data: "confirm_booking", messageRef: { chatId: 5999874045, messageId: 290 }, userId: 5999874045 },
      connectionId: "c43809be-6bf4-48a9-8709-d4352d8573a6",
      timestamp: "t",
    };
    expect(resolveRunInput(envelope)).toEqual(envelope);
  });

  it("keeps the queue consumer's full event envelope intact for message", () => {
    const envelope = {
      event_id: "ev-1",
      type: "message",
      channel: "tel egram",
      message: { session_id: "tg:5999874045", text: "hi" },
      payload: undefined,
      connectionId: "c43809be-6bf4-48a9-8709-d4352d8573a6",
      timestamp: "t",
    };
    expect(resolveRunInput(envelope)).toEqual(envelope);
  });

  it("unwraps the deploy `/instances` resume wrapper under payload", () => {
    const wrapped = {
      event_id: "resume-1",
      channel: "resume",
      payload: { hello: 1 },
      timestamp: "t",
    };
    expect(resolveRunInput(wrapped)).toEqual({ hello: 1 });
  });

  it("returns {} for an absent resume", () => {
    expect(resolveRunInput(undefined)).toEqual({});
  });
});