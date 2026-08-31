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
  send(params: { channel: string; sessionId?: string; text: string; messageId?: string; media?: ChatMedia[] }): Promise<{ messageId: string }>;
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
    const message = input.input?.message ?? input.config.message;
    return { channel, message, sender: "User" };
  });
};

export const chatOutputExecutor = (adapter: ChatAdapter | undefined): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config, step) => {
      const channel = field<string>(config, "channel", "web-chat");
      const text = field<string>(config, "text", "");
      const sessionId = field<string | undefined>(config, "sessionId", undefined);
      const media = resolveMedia(config);
      if (!adapter) {
        throw new Error(`Chat adapter not configured — no chat transport for channel "${channel}"`);
      }
      const out = await step<{ messageId?: string }>(`chat:${channel}`, () =>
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
