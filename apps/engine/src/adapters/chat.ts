import type { ChatAdapter, ChatPoll, ChatContact, ChatLocation, ChatVenue } from "@flenq/engine";
import type { Fetcher } from "@cloudflare/workers-types";
import type { MediaAttachment } from "@flenq/shared";
import type { ChatSessionBinding, ChatSessionStub } from "../env";

/**
 * Chat delivery adapter (architecture §7.11, spec §3.9).
 *
 * - `web-chat` → pushes the reply to the per-session `ChatSession` Durable Object
 *   (WebSocket broadcast + buffered history). `sessionId` selects the DO instance.
 * - `telegram` → posts a `TelegramSendRequest` to the connector's `/send` over the
 *   `TELEGRAM_CONNECTOR` service binding (the connector enqueues TG_OUT; delivery
 *   is async). `connectionId` names the connection's bot; `sessionId` is the
 *   serialized channel chat (`tg:<chat.id>`, from the inbound event).
 * - Other channels (whatsapp/email/slack) → **deferred connectors**: we return a
 *   safe synthetic `messageId` and log, so flows never error. The real transport is built
 *   as a per-Worker channel connector later.
 *
 * Without a `CHAT_SESSION` binding or a `sessionId`, web-chat degrades to a no-op return
 * (the reply is still produced by the agent; it just isn't delivered live). This keeps the
 * engine runnable in environments that don't provision the DO.
 */

/**
 * Resolves an edit/delete target to a raw Telegram message id. Numeric ids pass
 * through; engine correlation ids (returned by a prior Telegram Out) hit the
 * connector's token-gated `GET /messages/:correlationId` outbox resolver.
 */
async function resolveTelegramMessageId(
  binding: Fetcher,
  headers: Record<string, string>,
  messageId: number | string,
): Promise<number | undefined> {
  if (typeof messageId === "number") return messageId;
  const res = await binding.fetch(`https://connector-telegram/messages/${encodeURIComponent(messageId)}`, { headers });
  if (!res.ok) return undefined;
  const payload = (await res.json().catch(() => null)) as { receipt?: { telegramMessageId?: number } } | null;
  const id = payload?.receipt?.telegramMessageId;
  return typeof id === "number" ? id : undefined;
}

export function chatAdapter(env: {
  CHAT_SESSION?: ChatSessionBinding;
  TELEGRAM_CONNECTOR?: Fetcher;
  INTERNAL_TOKEN?: string;
}): ChatAdapter {
  const deliver = (sessionId?: string): ChatSessionStub | undefined => {
    if (!env.CHAT_SESSION || !sessionId) return undefined;
    const doId = env.CHAT_SESSION.idFromName(sessionId);
    return env.CHAT_SESSION.get(doId);
  };

  const telegramSend = async (params: {
    id: string;
    connectionId: string;
    sessionId: string;
    text: string;
    media?: MediaAttachment[];
    /** Tier 1 passthrough — keyboard/typing/edit/delete ride the same body (§11.2). */
    keyboard?: unknown;
    action?: { type: "typing" };
    edit?: { messageId: number | string; replaceMedia?: MediaAttachment };
    delete?: boolean;
    /** Tier 2 passthrough — structured kinds + pin/forward/reply/album (§11.3). */
    poll?: ChatPoll;
    contact?: ChatContact;
    location?: ChatLocation;
    venue?: ChatVenue;
    pin?: boolean;
    forwardTo?: string;
    replyTo?: number;
    mediaGroup?: boolean;
  }): Promise<{ messageId: string; delivered: boolean; noop?: string }> => {
    const binding = env.TELEGRAM_CONNECTOR;
    if (!binding) {
      console.warn(`[chat] no-op: TELEGRAM_CONNECTOR binding missing channel=telegram sessionId=${params.sessionId}`);
      return { messageId: params.id, delivered: false, noop: "TELEGRAM_CONNECTOR missing" };
    }
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (env.INTERNAL_TOKEN) headers["x-flenq-internal-token"] = env.INTERNAL_TOKEN;
    // Edit/delete target: a raw Telegram message id passes straight through; an
    // engine correlation id (what a prior Telegram Out returned as `messageId`)
    // resolves over the connector's outbox receipt before the body is built. A
    // missing receipt is a no-op, never an error — the target is simply gone.
    const requestedEdit = params.edit;
    const edit = requestedEdit
      ? await (async () => {
          const target = await resolveTelegramMessageId(binding, headers, requestedEdit.messageId);
          if (target === undefined) return undefined;
          return { messageId: target, ...(requestedEdit.replaceMedia ? { replaceMedia: requestedEdit.replaceMedia } : {}) };
        })()
      : undefined;
    if (requestedEdit && !edit) {
      console.warn(`[chat] telegram edit no-op: no receipt for correlationId=${requestedEdit.messageId}`);
      return { messageId: params.id, delivered: false, noop: "telegram message not found (no receipt)" };
    }
    const body = {
      // Receipts: the connector stores the delivered Telegram message_id under
      // this correlation id, so a later edit/delete can reference it (§11.2).
      correlationId: params.id,
      chat: { connectionId: params.connectionId, sessionId: params.sessionId },
      message: {
        text: params.text,
        ...(params.media && params.media.length ? { media: params.media } : {}),
        ...(params.keyboard ? { keyboard: params.keyboard } : {}),
        ...(params.action ? { action: params.action } : {}),
        ...(edit ? { edit } : {}),
        ...(params.delete ? { delete: true } : {}),
        ...(params.poll ? { poll: params.poll } : {}),
        ...(params.contact ? { contact: params.contact } : {}),
        ...(params.location ? { location: params.location } : {}),
        ...(params.venue ? { venue: params.venue } : {}),
        ...(params.pin ? { pin: true } : {}),
        ...(params.forwardTo ? { forwardTo: params.forwardTo } : {}),
        ...(typeof params.replyTo === "number" ? { replyTo: params.replyTo } : {}),
        ...(params.mediaGroup ? { mediaGroup: true } : {}),
      },
    };
    const res = await binding.fetch("https://connector-telegram/send", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.warn(`[chat] telegram send rejected ${res.status} connection=${params.connectionId} session=${params.sessionId}: ${detail.slice(0, 200)}`);
      return { messageId: params.id, delivered: false, noop: `telegram send rejected (${res.status})` };
    }
    console.log(`[chat] telegram enqueued connection=${params.connectionId} session=${params.sessionId} text="${params.text.slice(0, 60)}"`);
    return { messageId: params.id, delivered: true };
  };

  return {
    async send({
      channel,
      sessionId,
      text,
      media,
      messageId,
      connectionId,
      stoppedByUser,
      keyboard,
      action,
      edit,
      delete: shouldDelete,
      poll,
      contact,
      location,
      venue,
      pin,
      forwardTo,
      replyTo,
      mediaGroup,
    }) {
      const id = messageId ?? crypto.randomUUID();

      if (channel === "telegram") {
        if (!connectionId) {
          console.warn(`[chat] no-op: connectionId missing channel=telegram (chat_output has no telegram connection wiring)`);
          return { messageId: id, delivered: false, noop: "telegram connectionId missing" };
        }
        if (!sessionId) {
          console.warn(`[chat] no-op: sessionId missing channel=telegram (no inbound chat session)`);
          return { messageId: id, delivered: false, noop: "telegram sessionId missing" };
        }
        return telegramSend({
          id,
          connectionId,
          sessionId,
          text,
          media,
          ...(keyboard ? { keyboard } : {}),
          ...(action ? { action } : {}),
          ...(edit ? { edit } : {}),
          ...(shouldDelete ? { delete: true } : {}),
          ...(poll ? { poll } : {}),
          ...(contact ? { contact } : {}),
          ...(location ? { location } : {}),
          ...(venue ? { venue } : {}),
          ...(pin ? { pin: true } : {}),
          ...(forwardTo ? { forwardTo } : {}),
          ...(typeof replyTo === "number" ? { replyTo } : {}),
          ...(mediaGroup ? { mediaGroup: true } : {}),
        });
      }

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
