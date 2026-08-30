import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env";

interface ChatMessage {
  messageId: string;
  text: string;
  media?: unknown[];
  ts: number;
}

/**
 * Per-session chat Durable Object (architecture §7.11, spec §3.9).
 *
 * - Holds zero or more live WebSocket connections (the web-chat client(s)).
 * - `send()` persists the message to history (survives eviction) and broadcasts to
 *   every connected socket. Late-joining clients receive the buffered history on connect.
 * - History is capped at 100 messages per session.
 *
 * Web-chat is the v1 channel; WhatsApp/Telegram/email are separate connectors that do
 * not use this DO (they deliver via their own APIs). The engine's `ChatAdapter` routes by
 * `channel` and only targets this DO for `web-chat`.
 */
export class ChatSession extends DurableObject {
  private clients = new Set<WebSocket>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private async history(): Promise<ChatMessage[]> {
    return (await this.ctx.storage.get<ChatMessage[]>("history")) ?? [];
  }

  async send(msg: { text: string; media?: unknown[]; messageId: string }): Promise<void> {
    const stored: ChatMessage = { messageId: msg.messageId, text: msg.text, media: msg.media, ts: Date.now() };
    const hist = await this.history();
    hist.push(stored);
    if (hist.length > 100) hist.shift();
    await this.ctx.storage.put("history", hist);

    const payload = JSON.stringify({ type: "message", ...stored });
    for (const ws of this.clients) {
      try {
        ws.send(payload);
      } catch {
        // drop dead socket; cleaned up on close/error
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      server.accept();
      const hist = await this.history();
      server.send(JSON.stringify({ type: "history", messages: hist }));
      this.clients.add(server);
      server.addEventListener("close", () => this.clients.delete(server));
      server.addEventListener("error", () => this.clients.delete(server));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname.endsWith("/history")) {
      return new Response(JSON.stringify(await this.history()), {
        headers: { "content-type": "application/json" },
      });
    }

    return new Response("Not Found", { status: 404 });
  }
}
