import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field } from "./util";

/** Chat boundary (spec §C — Langflow conversation baseline). */
export interface ChatMedia {
  /** Fetchable URL (relative `/media/{key}` or absolute). Points to R2 via the engine proxy. */
  url: string;
  key?: string;
  contentType?: string;
}
export interface ChatAdapter {
  send(params: {
    channel: string;
    sessionId?: string;
    text: string;
    messageId?: string;
    media?: ChatMedia[];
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
    const channel = (input.input?.channel as string | undefined) ?? field<string>(config, "channel", "web-chat");
    // Inbound from ChatSession DO is InboundEvent { message:{text}, payload, ... } or {text} or {message:string}
    const raw = (input.input?.message ?? input.input?.text ?? input.input?.payload ?? input.config.message) as unknown;
    let message: string | undefined;
    if (typeof raw === "string") message = raw;
    else if (raw && typeof raw === "object") {
      const o = raw as Record<string, unknown>;
      if (typeof o.text === "string") message = o.text;
      else if (typeof o.message === "string") message = o.message;
      else if (o.message && typeof o.message === "object" && typeof (o.message as Record<string, unknown>).text === "string")
        message = String((o.message as Record<string, unknown>).text);
    }
    return { channel, message: message ?? raw, sender: "User" };
  });
};

export const chatOutputExecutor = (adapter: ChatAdapter | undefined): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config, step) => {
      const channel = field<string>(config, "channel", "web-chat");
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
      const media = resolveMedia(config);
      if (!adapter) {
        throw new Error(`Chat adapter not configured — no chat transport for channel "${channel}"`);
      }
      const out = await step<{ messageId?: string; delivered?: boolean; noop?: string }>(`chat:${channel}`, () =>
        adapter.send({ channel, sessionId, text, media }),
      );
      return { channel, ...out, media: media ?? [] };
    });
  };
};

/** Build media attachment refs from config: either from a prior node's output url, or an array. */
function resolveMedia(config: Record<string, unknown>): ChatMedia[] | undefined {
  const mediaUrl = field<string | undefined>(config, "mediaUrl", undefined);
  if (mediaUrl) {
    return [{ url: mediaUrl, contentType: field<string | undefined>(config, "mediaType", undefined) }];
  }
  const arr = config.media;
  if (Array.isArray(arr)) {
    return arr.filter((m) => !!m && typeof m === "object" && "url" in (m as object)) as ChatMedia[];
  }
  return undefined;
}
