import type { ChatAdapter } from "@flenq/engine";
import type { ChatSessionBinding, ChatSessionStub } from "../env";

/**
 * Chat delivery adapter (architecture §7.11, spec §3.9).
 *
 * - `web-chat` → pushes the reply to the per-session `ChatSession` Durable Object
 *   (WebSocket broadcast + buffered history). `sessionId` selects the DO instance.
 * - Other channels (whatsapp/telegram/email/slack) → **deferred connectors**: we return a
 *   safe synthetic `messageId` and log, so flows never error. The real transport is built
 *   as a per-Worker channel connector later.
 *
 * Without a `CHAT_SESSION` binding or a `sessionId`, web-chat degrades to a no-op return
 * (the reply is still produced by the agent; it just isn't delivered live). This keeps the
 * engine runnable in environments that don't provision the DO.
 */
export function chatAdapter(env: { CHAT_SESSION?: ChatSessionBinding }): ChatAdapter {
  const deliver = (sessionId?: string): ChatSessionStub | undefined => {
    if (!env.CHAT_SESSION || !sessionId) return undefined;
    const doId = env.CHAT_SESSION.idFromName(sessionId);
    return env.CHAT_SESSION.get(doId);
  };

  return {
    async send({ channel, sessionId, text, media, messageId, stoppedByUser }) {
      const id = messageId ?? crypto.randomUUID();

      if (channel === "web-chat" || channel === "web_chat") {
        if (!env.CHAT_SESSION) {
          console.warn(`[chat] no-op: CHAT_SESSION binding missing channel=${channel} sessionId=${sessionId}`);
          return { messageId: id, delivered: false, noop: "CHAT_SESSION missing" };
        }
        if (!sessionId) {
          console.warn(`[chat] no-op: sessionId missing channel=${channel} (globals not resolved)`);
          return { messageId: id, delivered: false, noop: "sessionId missing" };
        }
        const stub = deliver(sessionId);
        console.log(`[chat] stub.send session=${sessionId} text="${text.slice(0, 60)}"${stoppedByUser ? " stoppedByUser" : ""}`);
        await stub!.send({ text, media, messageId: id, ...(stoppedByUser ? { stoppedByUser: true } : {}) });
        return { messageId: id, delivered: true };
      }

      // Deferred connectors: never break the run.
      console.log(`[chat] channel "${channel}" not wired yet (connector deferred): ${text.slice(0, 120)}`);
      return { messageId: id };
    },

    async sendEvent({ sessionId, messageId, type, ...rest }) {
      if (!sessionId || !env.CHAT_SESSION) return;
      const stub = deliver(sessionId);
      await stub!.send({ type, messageId, ...rest } as never);
    },
  };
}
