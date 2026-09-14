/**
 * AI chat-thread titles (spec §4.3). The API asks the engine (POST
 * `/internal/chat-title`) after a thread's first exchange; this module labels it
 * with a fast Workers AI model. Best-effort: any failure or empty input returns
 * null and the API falls back to a deterministic first-message title.
 */
import { createLogger } from "@flenq/shared";

const log = createLogger({ service: "engine" });

/** Fast Workers AI model — same family the engine uses for memory extraction. */
export const CHAT_TITLE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const SYSTEM_PROMPT =
  "You title chat-thread conversations for a sidebar. Given the first exchange below, reply with ONE short headline of at most 6 words that plainly describes what the user is asking. Lowercase, no punctuation, no quotes, no trailing period. Reply with the headline only.";

type TitleEnv = {
  AI?: { run: (model: string, input: Record<string, unknown>, options?: Record<string, unknown>) => Promise<unknown> };
};

/** The compact excerpt the model labels: the first user+assistant exchange, bounded. */
export function titleExcerpt(history: Array<{ role?: string; text?: string }>): string {
  const exchange = history
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.text === "string" && m.text.trim().length > 0)
    .slice(0, 2)
    .map((m) => `${m.role}: ${String(m.text).trim()}`);
  return exchange.join("\n").slice(0, 800);
}

/** Call Workers AI for the headline. Returns null on empty input or any failure. */
export async function generateChatTitle(env: TitleEnv, excerpt: string): Promise<string | null> {
  if (!env.AI || !excerpt.trim()) return null;
  try {
    const { response } = (await env.AI.run(
      CHAT_TITLE_MODEL,
      {
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: excerpt },
        ],
        temperature: 0,
        max_tokens: 32,
      },
      {},
    )) as { response?: string | string[] | null };
    const text = Array.isArray(response) ? response[0] : response;
    const title = String(text ?? "").replace(/\s+/g, " ").trim();
    return title ? title.slice(0, 80) : null;
  } catch (err) {
    log.warn("chat.title.ai.failed", undefined, { error: String(err) });
    return null;
  }
}