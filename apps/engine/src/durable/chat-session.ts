import { DurableObject } from "cloudflare:workers";
import { chatMessageToEvent } from "./chat-inbound";
import type { Env } from "../env";

interface ChatMessage {
  messageId: string;
  text: string;
  media?: unknown[];
  ts: number;
}

const SESSION_KEY = "session_id";

/**
 * Per-session chat Durable Object (architecture §7.11, spec §3.9).
 *
 * **Outbound** (delivery):
 * - Holds zero or more live WebSocket connections (the web-chat client(s)).
 * - `send()` persists the message to history (survives eviction) and broadcasts to
 *   every connected socket. Late-joining clients receive the buffered history on connect.
 * - History is capped at 100 messages per session.
 *
 * **Inbound** (ingest — the chat producer):
 * - A visitor message arriving on the socket (`ws.onmessage`) or via
 *   `POST /message` is enqueued as an `InboundEvent` on `INBOUND_QUEUE`, waking the
 *   parked instance. The instance's reply then comes back through `send()` above.
 * - The session id is taken from the `?session=` query param the engine Worker sets
 *   when proxying `/chat/<sessionId>` into this DO (persisted in storage so RPC
 *   `send()` calls don't need it).
 *
 * Web-chat is the v1 channel; WhatsApp/Telegram/email are separate connectors that do
 * not use this DO (they deliver via their own APIs). The engine's `ChatAdapter` routes by
 * `channel` and only targets this DO for `web-chat`.
 */
export class ChatSession extends DurableObject<Env> {
  private clients = new Set<WebSocket>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private async history(): Promise<ChatMessage[]> {
    return (await this.ctx.storage.get<ChatMessage[]>("history")) ?? [];
  }

  private async rememberSession(session: string): Promise<void> {
    await this.ctx.storage.put(SESSION_KEY, session);
  }

  private async sessionId(): Promise<string | undefined> {
    return this.ctx.storage.get<string>(SESSION_KEY);
  }

  /** Visitor message → INBOUND_QUEUE → parked instance resumes. */
  private async ingest(text: string): Promise<boolean> {
    const session = await this.sessionId();
    if (!session || typeof text !== "string" || !text.trim()) return false;
    try {
      await this.env.INBOUND_QUEUE.send(chatMessageToEvent(session, text.trim()));
      return true;
    } catch (err) {
      console.error(`[chat] enqueue failed for session ${session}:`, err);
      return false;
    }
  }

  private handleInbound(data: string): void {
    let text = data;
    try {
      const parsed = JSON.parse(data) as { text?: unknown };
      if (typeof parsed?.text === "string") text = parsed.text;
    } catch {
      // plain text message
    }
    void this.ingest(text);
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

    const session = url.searchParams.get("session");
    if (session) await this.rememberSession(session);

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
      server.addEventListener("message", (event: MessageEvent) => this.handleInbound(String(event.data)));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === "POST" && url.pathname.endsWith("/message")) {
      const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
      const text = typeof body?.text === "string" ? body.text : "";
      const ok = await this.ingest(text);
      if (!ok) return new Response("Bad Request", { status: 400 });
      return new Response(JSON.stringify({ ok: true }), { status: 202, headers: { "content-type": "application/json" } });
    }

    if (url.pathname.endsWith("/history")) {
      return new Response(JSON.stringify(await this.history()), {
        headers: { "content-type": "application/json" },
      });
    }

    return new Response("Not Found", { status: 404 });
  }
}