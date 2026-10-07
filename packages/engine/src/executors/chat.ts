import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field, extractMedia, dedupeMedia } from "./util";
import { kindFor, type MediaAttachment } from "@flenq/shared";

/** Chat boundary (spec §C — Langflow conversation baseline). */
export type ChatMedia = MediaAttachment;
/** Tier 2 (telegram §11.3) structured send shapes — mirror the connector schema. */
export interface ChatPoll {
  question: string;
  options: string[];
  isQuiz?: boolean;
  /** 0-based id of the right answer option. Required by Telegram when isQuiz is true. */
  correct_option_id?: number;
  allowsMultipleAnswers?: boolean;
  openPeriod?: number;
  isAnonymous?: boolean;
}
export interface ChatContact {
  phoneNumber: string;
  firstName: string;
  lastName?: string;
  vcard?: string;
}
export interface ChatLocation {
  latitude: number;
  longitude: number;
  horizontalAccuracy?: number;
  livePeriod?: number;
  heading?: number;
}
export interface ChatVenue {
  latitude: number;
  longitude: number;
  title: string;
  address: string;
  foursquareId?: string;
  googlePlaceId?: string;
}
export interface ChatAdapter {
  send(params: {
    channel: string;
    sessionId?: string;
    text: string;
    messageId?: string;
    media?: MediaAttachment[];
    /**
     * Serialized channel connection id that owns this reply (e.g. the telegram
     * connection row for channel `telegram`). Set on the `chat_output` node or
     * the run globals; required for non-web-chat egress.
     */
    connectionId?: string;
    /** True when the turn was stopped by the user (spec §8) — deliver the
     *  partial as an explicitly incomplete reply, never a complete answer. */
    stoppedByUser?: boolean;
    /** Tier 1 (telegram): inline/reply keyboard markup config (channel-ignored). */
    keyboard?: unknown;
    /** Tier 1 (telegram): show the typing indicator before the message. */
    action?: { type: "typing" };
    /** Tier 1 (telegram): edit an already-sent message (id ± media swap). */
    edit?: {
      /** Telegram message id, OR the engine's correlation id a prior send
       *  returned (the adapter resolves it to the provider id). */
      messageId: number | string;
      replaceMedia?: MediaAttachment;
    };
    /** Tier 1 (telegram): delete an already-sent message. */
    delete?: boolean;
    /** Tier 2 (telegram): send a poll / contact / location / venue instead of
     *  the text/media path (connector dispatches on presence, §11.3). */
    poll?: ChatPoll;
    contact?: ChatContact;
    location?: ChatLocation;
    venue?: ChatVenue;
    /** Tier 2 (telegram): pin the delivered message (pinChatMessage). */
    pin?: boolean;
    /** Tier 2 (telegram): forward the delivered message onward (chat id or @username). */
    forwardTo?: string;
    /** Tier 2 (telegram): reply to a specific prior message id. */
    replyTo?: number;
    /** Tier 2 (telegram): deliver media[] as one album (sendMediaGroup). */
    mediaGroup?: boolean;
  }): Promise<{ messageId: string; delivered?: boolean; noop?: string }>;
  /**
   * Push a progressive/live event (status, stream delta, etc.) to the session's
   * channel. Used by the streaming sink to animate "thinking" and stream text
   * before the final message lands. Optional; falls back to no-op when absent.
   */
  sendEvent?(params: { sessionId?: string; messageId?: string; type: string; [k: string]: unknown }): Promise<void>;
}

/**
 * Chat input/output executors.
 *
 * chat_input: yields the inbound message into the graph.
 * chat_output: sends the reply to a channel via the ChatAdapter (web chat
 *   default). `media` refs (e.g. from a media.put node written to R2) are
 *   attached to the reply so the end-user chat UI renders the attachment.
 */
export const chatInputExecutor: Executor = async (input: ExecutorInput): Promise<Record<string, unknown>> => {
  return runExecutor(input, async (config) => {
    // Inbound event's channel wins (real runs); then the block's pinned type
    // (telegram_input never falls back to web-chat — the visible bug on test
    // runs via /test-node, where there's no inbound event); then config.
    const pinnedChannel =
      input.nodeType === "telegram_input" || input.nodeType === "telegram_output" ? "telegram" : undefined;
    const channel = (input.input?.channel as string | undefined) ?? pinnedChannel ?? field<string>(config, "channel", "web-chat");
    // Inbound from ChatSession DO is InboundEvent { message:{text, media}, payload, ... } or {text} or {message:string}
    const raw = (input.input?.message ?? input.input?.text ?? input.input?.payload ?? input.config.message) as unknown;
    let message: string | undefined;
    let media: MediaAttachment[] = [];
    if (typeof raw === "string") message = raw;
    else if (raw && typeof raw === "object") {
      const o = raw as Record<string, unknown>;
      if (typeof o.text === "string") message = o.text;
      else if (typeof o.message === "string") message = o.message;
      else if (o.message && typeof o.message === "object" && typeof (o.message as Record<string, unknown>).text === "string")
        message = String((o.message as Record<string, unknown>).text);
      if (Array.isArray(o.media)) {
        media = o.media.filter((m) => !!m && typeof m === "object" && typeof (m as { url?: unknown }).url === "string") as MediaAttachment[];
      }
    }
    return { channel, message: message ?? raw, sender: "User", media };
  });
};

export const chatOutputExecutor = (adapter: ChatAdapter | undefined, opts?: { channel?: string }): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config) => {
      // Pinned channel (e.g. standalone `telegram_output`) wins over config, so
      // these blocks always egress on their fixed channel regardless of config.
      const channel = opts?.channel ?? field<string>(config, "channel", "web-chat");
      const text = field<string>(config, "text", "");
      // Resolve the session that owns this reply. Prefer the node config, then
      // run globals (workflow sets globals.sessionId = instanceId), then the
      // inbound event itself (message.session_id / payload.*) so delivery is
      // robust even if globals fail to propagate between layers.
      const inboundEvent = input.input as
        | { message?: unknown; payload?: unknown }
        | undefined;
      const inboundMsg = inboundEvent?.message as { session_id?: unknown } | undefined;
      const inboundPayload = inboundEvent?.payload as { sessionId?: unknown; session_id?: unknown } | undefined;
      const inboundSession =
        inboundMsg?.session_id ?? inboundPayload?.sessionId ?? inboundPayload?.session_id;
      const sessionId =
        (field<string | undefined>(config, "sessionId", undefined) as string | undefined) ??
        (input.globals?.sessionId as string | undefined) ??
        (input.globals?.instanceId as string | undefined) ??
        ((typeof inboundSession === "string" && inboundSession) || undefined);
      // Channel egress (telegram/whatsapp/email) is connection-addressed: the
      // `chat_output` node names the connection that owns this reply, or the run
      // globals carry it (set by the flow builder / deploy wiring).
      const connectionId =
        (field<string | undefined>(config, "connectionId", undefined) as string | undefined) ??
        (input.globals?.connectionId as string | undefined);
      const media = resolveMedia(config) ?? mediaFromUpstream(input.outputs);
      // Send→Stop (spec §8): when the user cancelled this turn, deliver the
      // partial as a `stoppedByUser` reply instead of a complete answer — and if
      // nothing was streamed at all, skip delivery entirely (nothing to show).
      const stoppedByUser = !!(await input.cancelCheck?.());
      if (stoppedByUser && !text.trim()) {
        return { channel, stoppedByUser: true, media: media ?? [] };
      }
      if (!adapter) {
        throw new Error(`Chat adapter not configured — no chat transport for channel "${channel}"`);
      }
      // Delivery is inline inside this node's already-durable step (runExecutor
      // wraps the whole executor, including this call). No nested `step(...)`
      // here: Cloudflare Workflows drops nested durable steps on resume-replay,
      // which silently killed telegram delivery on parked→resumed turns.
      const keyboard = field<Record<string, unknown> | undefined>(config, "keyboard", undefined);
      const action = field<string | undefined>(config, "action", undefined);
      // Lifecycle: target a previously-sent message by its engine correlation id
      // (what the Telegram Out node returned as `messageId`) or a raw Telegram
      // message id. Numeric strings coerce to numbers so both work from config.
      const editMessageIdRaw = field<string | number | undefined>(config, "editMessageId", undefined);
      const editMessageId =
        typeof editMessageIdRaw === "string" && /^\d+$/.test(editMessageIdRaw) ? Number(editMessageIdRaw) : editMessageIdRaw;
      const deleteMessage = field<boolean | undefined>(config, "deleteMessage", undefined);
      // Tier 2 structured kinds (§11.3): `kind` selects WHICH config field is
      // sent — presence of that payload makes the connector dispatch
      // sendPoll/sendContact/sendLocation/sendVenue instead of text/media.
      const kind = field<string>(config, "kind", "text");
      const asObject = (name: string): Record<string, unknown> | undefined => {
        const v = field<unknown>(config, name, undefined);
        return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
      };
      const pollConfig = kind === "poll" ? asObject("pollConfig") : undefined;
      const contactConfig = kind === "contact" ? asObject("contactConfig") : undefined;
      const locationConfig = kind === "location" ? asObject("locationConfig") : undefined;
      const venueConfig = kind === "venue" ? asObject("venueConfig") : undefined;
      // Post-send / reply ops (message-level, ride the same envelope).
      const pinMessage = field<boolean | undefined>(config, "pinMessage", undefined);
      const forwardTo = field<string | undefined>(config, "forwardTo", undefined);
      const replyToRaw = field<string | number | undefined>(config, "replyToMessageId", undefined);
      const replyTo =
        typeof replyToRaw === "string" && /^\d+$/.test(replyToRaw) ? Number(replyToRaw) : replyToRaw;
      const mediaGroup = field<boolean | undefined>(config, "mediaGroup", undefined);
      const out = await adapter.send({
        channel,
        sessionId,
        text,
        media,
        ...(connectionId ? { connectionId } : {}),
        ...(stoppedByUser ? { stoppedByUser: true } : {}),
        ...(keyboard ? { keyboard } : {}),
        ...(action === "typing" ? { action: { type: "typing" } } : {}),
        ...(editMessageId !== undefined && editMessageId !== "" ? { edit: { messageId: editMessageId } } : {}),
        ...(deleteMessage ? { delete: true } : {}),
        ...(pollConfig ? { poll: pollConfig as unknown as ChatPoll } : {}),
        ...(contactConfig ? { contact: contactConfig as unknown as ChatContact } : {}),
        ...(locationConfig ? { location: locationConfig as unknown as ChatLocation } : {}),
        ...(venueConfig ? { venue: venueConfig as unknown as ChatVenue } : {}),
        ...(pinMessage ? { pin: true } : {}),
        ...(forwardTo ? { forwardTo } : {}),
        ...(typeof replyTo === "number" ? { replyTo } : {}),
        ...(mediaGroup ? { mediaGroup: true } : {}),
      });
      return { channel, ...out, media: media ?? [], ...(stoppedByUser ? { stoppedByUser: true } : {}) };
    });
  };
};

/**
 * Generic fallback: when chat_output has no explicit media wiring, attach the
 * media any upstream node produced (the agent carried under `media`, a
 * media.put node, a screenshot, a future image_gen). Shape-based and
 * tool-agnostic — never keyed to a tool name, so no tool is privileged.
 */
function mediaFromUpstream(outputs: Record<string, unknown>): MediaAttachment[] | undefined {
  const collected = extractMedia(outputs);
  return collected.length ? dedupeMedia(collected) : undefined;
}

/** Build media attachment refs from config: either from a prior node's output url, or an array. */
function resolveMedia(config: Record<string, unknown>): MediaAttachment[] | undefined {
  const mediaUrl = field<string | undefined>(config, "mediaUrl", undefined);
  if (mediaUrl) {
    const contentType = field<string | undefined>(config, "mediaType", undefined);
    return [{ url: mediaUrl, contentType, kind: kindFor(contentType) }];
  }
  const arr = config.media;
  if (Array.isArray(arr)) {
    return arr
      .filter((m) => !!m && typeof m === "object" && "url" in (m as object))
      .map((m) => {
        const o = m as Record<string, unknown>;
        const contentType = typeof o.contentType === "string" ? o.contentType : undefined;
        return { ...o, contentType, kind: (o.kind as MediaAttachment["kind"]) ?? kindFor(contentType, typeof o.name === "string" ? o.name : undefined) } as MediaAttachment;
      });
  }
  return undefined;
}
