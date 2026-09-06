/**
 * Pure chat→InboundEvent builder. Kept free of Cloudflare runtime imports so the
 * ChatSession DO's inbound path is unit-testable (mirrors `poll-core.ts`).
 */
import { InboundEvent, type MediaAttachment } from "@flenq/shared";

/** Builds the event the ChatSession DO enqueues when a visitor sends a message. */
export function chatMessageToEvent(
  sessionId: string,
  text: string,
  media?: MediaAttachment[],
): InboundEvent {
  const message = text.trim();
  const now = new Date().toISOString();
  return {
    event_id: crypto.randomUUID(),
    instance_id: sessionId,
    type: "message",
    channel: "web-chat",
    timestamp: now,
    message: {
      session_id: sessionId,
      sender: "User",
      text: message,
      channel: "web-chat",
      timestamp: now,
      ...(media?.length ? { media } : {}),
    },
  };
}