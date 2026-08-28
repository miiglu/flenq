import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field } from "./util";

/** Chat boundary (spec §C — Langflow conversation baseline). */
export interface ChatAdapter {
  send(params: { channel: string; sessionId?: string; text: string; messageId?: string }): Promise<{ messageId: string }>;
}

/**
 * Chat input/output executors.
 *
 * chat_input: yields the inbound message into the graph.
 * chat_output: sends the reply to a channel via the ChatAdapter (web chat
 *   default). Falls back gracefully before the web-chat connector is wired.
 */
export const chatInputExecutor: Executor = async (input: ExecutorInput): Promise<Record<string, unknown>> => {
  return runExecutor(input, async (config) => {
    const channel = field<string>(config, "channel", "web-chat");
    const message = (input as unknown as { message?: unknown }).message ?? input.config.message;
    return { channel, message, sender: "User" };
  });
};

export const chatOutputExecutor = (adapter: ChatAdapter | undefined): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config, step) => {
      const channel = field<string>(config, "channel", "web-chat");
      const text = field<string>(config, "text", "");
      if (!adapter) {
        return { channel, sent: false, fallback: true };
      }
      const out = await step(`chat:${channel}`, () => adapter.send({ channel, text }));
      return { channel, ...out };
    });
  };
};
