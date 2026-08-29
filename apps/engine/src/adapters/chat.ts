import type { ChatAdapter } from "@flenq/engine";
import type { ChatSessionBinding } from "../env";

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
  return {
    async send({ channel, sessionId, text, media, messageId }) {
      const id = messageId ?? crypto.randomUUID();

      if (channel === "web-chat" || channel === "web_chat") {
        if (!env.CHAT_SESSION || !sessionId) {
          return { messageId: id };
        }
        const doId = env.CHAT_SESSION.idFromName(sessionId);
        const stub = env.CHAT_SESSION.get(doId);
        await stub.send({ text, media, messageId: id });
        return { messageId: id };
      }

      // Deferred connectors: never break the run.
      console.log(`[chat] channel "${channel}" not wired yet (connector deferred): ${text.slice(0, 120)}`);
      return { messageId: id };
    },
  };
}
