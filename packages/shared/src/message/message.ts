/**
 * Message model — the single unit of conversation (borrowed from Langflow,
 * see borrowed-baseline-spec.md §C2).
 *
 * `session_id` is the memory scope. Streaming is modeled via `stream_url`
 * rather than buffering the whole reply. Roles are explicit for real agent memory.
 */
import { z } from "zod";
import { MediaAttachment } from "./media";

export const MessageRole = z.enum(["User", "AI", "System", "Tool"]);
export type MessageRole = z.infer<typeof MessageRole>;

export const ContentBlock = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("media"), path: z.string(), mime: z.string().optional() }),
]);
export type ContentBlock = z.infer<typeof ContentBlock>;

export const Message = z.object({
  id: z.string().optional(),
  session_id: z.string(), // conversation thread id — scope of "memory"
  context_id: z.string().optional(), // sub-context within a session
  sender: MessageRole,
  sender_name: z.string().optional(), // display label
  text: z.string(), // via content_blocks OR legacy plain text
  content_blocks: z.array(ContentBlock).optional(), // multimodal
  files: z.array(z.object({ path: z.string() })).optional(), // attachments / media
  /** Normalized attachments (media-and-voice-v1.md §1) on both inbound and outbound. */
  media: z.array(MediaAttachment).optional(),
  stream_url: z.string().optional(), // when streaming, not a complete string
  channel: z.string().optional(), // web-chat | whatsapp | gmail | email | telegram | sms
  timestamp: z.string().optional(),
});
export type Message = z.infer<typeof Message>;

/**
 * Payload passed from a connector Worker → queue → engine that resumes a
 * waiting agent instance (spec §5.3). The `message` carries the conversation;
 * `event` names the trigger type.
 */
export const InboundEvent = z.object({
  event_id: z.string(), // idempotency/dedupe key (at-least-once delivery)
  instance_id: z.string(), // target installed agent's Workflow instance
  type: z.enum(["message", "webhook", "cron", "approval", "data_change", "callback_query", "poll_answer"]),
  channel: z.string().optional(),
  message: Message.optional(),
  payload: z.record(z.unknown()).optional(), // non-chat webhook/cron data
  /**
   * Serialized channel connection id that owns this inbound (e.g. the telegram
   * connection row). The engine threads it into the run globals so a generic
   * `chat_output` can address its reply on the same bot that received the
   * message — without hard-coding a connectionId on the node.
   */
  connectionId: z.string().optional(),
  timestamp: z.string().optional(),
});
export type InboundEvent = z.infer<typeof InboundEvent>;
