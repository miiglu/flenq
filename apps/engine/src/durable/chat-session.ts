import { DurableObject } from "cloudflare:workers";
import { chatMessageToEvent } from "./chat-inbound";
import type { Env } from "../env";
import type { MediaAttachment } from "@flenq/shared";

interface ChatMessage {
  messageId: string;
  role: "user" | "assistant";
  text: string;
  media?: MediaAttachment[];
  /** True when an assistant reply was stopped by the user (spec §8) — the
   *  partial text is preserved but never treated as a completed answer. */
  stoppedByUser?: boolean;
  ts: number;
}

/** A tool-execution card, persisted so tool cards survive a refresh/reopen
 *  (the live UI replays `tools` from the history frame, spec §4.5). Ids are
 *  `${name}-${callIndex}-${argIndex}` and only unique within a single run — the
 *  next run re-emits the same fingerprints, so storage UPSERTS those cards in
 *  place (they become the "current" run's snapshot) while steps absent from the
 *  new run remain from before. Cards from sequential runs therefore accumulate
 *  up to the cap, never duplicated. */
interface StoredTool {
  id: string;
  name: string;
  args?: Record<string, unknown>;
  status: "running" | "ok" | "error";
  summary?: string;
  error?: string;
  ts: number;
}

const SESSION_KEY = "session_id";
const HANDOFF_KEY = "handoff_decision";
const CANCEL_KEY = "cancel_requested";

interface HandoffDecision {
  action: "approve" | "deny";
  at: number;
  source?: string;
}

/**
 * Per-session chat Durable Object (architecture §7.11, spec §3.9).
 *
 * **Outbound** (delivery):
 * - Holds zero or more live WebSocket connections (the web-chat client(s))
 *   using the **hibernation WebSocket API** (`ctx.acceptWebSocket`), so the DO
 *   may be evicted/parked without dropping live sockets — they are restored
 *   from `ctx.getWebSockets()` when the DO is re-instantiated.
 * - `send()` persists the message to history (survives eviction) and broadcasts
 *   to every connected socket. Late-joining clients receive buffered history.
 * - History is capped at 100 messages per session.
 *
 * **Inbound** (ingest — the chat producer):
 * - A visitor message arriving on the socket (`webSocketMessage`) or via
 *   `POST /message` is enqueued as an `InboundEvent` on `INBOUND_QUEUE`, waking
 *   the parked instance. The instance's reply comes back through `send()` above.
 * - The session id is taken from the `?session=` query param the engine Worker
 *   sets when proxying `/chat/<sessionId>` into this DO (persisted in storage so
 *   RPC `send()` calls don't need it).
 *
 * Web-chat is the v1 channel; WhatsApp/Telegram/email are separate connectors.
 */
export class ChatSession extends DurableObject<Env> {
  private clients = new Set<WebSocket>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Client-heartbeat auto-response: the browser cannot send raw WebSocket ping
    // frames, so the client sends an application-level text `"ping"` every ~30s
    // to keep the edge's idle timeout from closing the connection. The runtime
    // answers `"pong"` here without waking this DO (hibernation-friendly) —
    // inbound "ping"/"pong" are ignored by handleInbound.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    // Restore sockets that survived an eviction (hibernation). The runtime keeps
    // these connections open across evictions; we must re-attach handlers and
    // re-add them to the broadcast set so send() still reaches them.
    for (const ws of this.ctx.getWebSockets()) {
      this.clients.add(ws);
      ws.addEventListener("message", (event: MessageEvent) => {
        this.handleInbound(String(event.data));
      });
    }
  }

  private async history(): Promise<ChatMessage[]> {
    return (await this.ctx.storage.get<ChatMessage[]>("history")) ?? [];
  }

  private async tools(): Promise<StoredTool[]> {
    return (await this.ctx.storage.get<StoredTool[]>("tools")) ?? [];
  }

  /** Persist a message (assistant reply or user inbound) to the capped history buffer. */
  private async store(entry: ChatMessage): Promise<void> {
    const hist = await this.history();
    hist.push(entry);
    if (hist.length > 100) hist.shift();
    await this.ctx.storage.put("history", hist);
  }

  /** Persist a tool card, upserting by id (a running→ok/error card replaces the
   *  same id) into the capped buffer. Separate from `history` so the transcript
   *  and the run's tool trail never pollute each other. */
  private async storeTool(tool: StoredTool): Promise<void> {
    const tools = await this.tools();
    const idx = tools.findIndex((t) => t.id === tool.id);
    if (idx >= 0) tools[idx] = tool;
    else tools.push(tool);
    if (tools.length > 100) tools.shift();
    await this.ctx.storage.put("tools", tools);
  }

  private broadcast(payload: string): void {
    for (const ws of this.clients) {
      try {
        ws.send(payload);
      } catch {
        // drop dead socket; cleaned up on close/error
      }
    }
  }

  private async rememberSession(session: string): Promise<void> {
    await this.ctx.storage.put(SESSION_KEY, session);
  }

  private async sessionId(): Promise<string | undefined> {
    return this.ctx.storage.get<string>(SESSION_KEY);
  }

  /** Visitor message → persist+broadcast → INBOUND_QUEUE → parked instance resumes. */
  private async ingest(text: string, media?: MediaAttachment[]): Promise<boolean> {
    const session = await this.sessionId();
    const mediaCount = media?.length ?? 0;
    console.log(`[chat] ingest text="${text.slice(0, 40)}" session=${session} media=${mediaCount} clients=${this.clients.size}`);
    if (!session || typeof text !== "string" || !text.trim()) {
      console.warn(`[chat] ingest skip: no session or empty text session=${session}`);
      return false;
    }
    const trimmed = text.trim();
    // A fresh user message starts a new turn — clear any cancel request from a
    // previous turn so a stale flag can never stop the one just sent.
    await this.ctx.storage.delete(CANCEL_KEY);
    // Persist the user message so the full transcript (user + assistant) survives
    // close/reopen, and broadcast it so every connected client sees it live.
    const stored: ChatMessage = {
      messageId: crypto.randomUUID(),
      role: "user",
      text: trimmed,
      ...(media?.length ? { media } : {}),
      ts: Date.now(),
    };
    await this.store(stored);
    this.broadcast(JSON.stringify({ type: "message", ...stored, sender: "User", timestamp: new Date(stored.ts).toISOString() }));
    try {
      await this.env.CHAT_QUEUE.send(chatMessageToEvent(session, trimmed, media));
      console.log(`[chat] enqueued for ${session}`);
      return true;
    } catch (err) {
      console.error(`[chat] enqueue failed for session ${session}:`, err);
      return false;
    }
  }

  private handleInbound(data: string): void {
    // Heartbeat traffic is answered by setWebSocketAutoResponse — never treat it
    // as a visitor message.
    if (data === "ping" || data === "pong") return;
    let text = data;
    let media: MediaAttachment[] | undefined;
    let control: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(data) as Record<string, unknown>;
      if (typeof parsed?.text === "string") {
        text = parsed.text;
        if (Array.isArray(parsed.media)) {
          media = (parsed.media as Array<Record<string, unknown>>)
            .filter((m) => !!m && typeof m === "object" && typeof m.url === "string")
            .map((m) => ({
              ...m,
              kind: (m.kind as MediaAttachment["kind"]) ?? undefined,
              url: m.url as string,
            })) as MediaAttachment[];
        }
      } else if (parsed && typeof parsed === "object" && parsed.kind === "handoff") {
        // Chat-side Approve/Deny control frame — not a chat message. Store it in
        // the decision mailbox so a blocking browser handoff can consume it.
        control = { kind: "handoff", ...parsed };
      } else if (parsed && typeof parsed === "object" && parsed.kind === "cancel") {
        // Send→Stop (spec §8): a control frame, not a chat message. Sets the
        // cancel flag the running engine polls between ReAct iterations.
        control = { kind: "cancel" };
      }
    } catch {
      // plain text message
    }
    if (control) {
      if (control.kind === "cancel") {
        void this.applyCancelControl();
      } else {
        void this.applyHandoffControl(control);
      }
      return;
    }
    void this.ingest(text, media);
  }

  /**
   * Send→Stop (spec §8): set the cancel flag the running engine polls between
   * ReAct iterations, and broadcast `accepted` so the composer flips its Stop
   * button to a "stopping…" state. The flag is cleared when the run finishes
   * (`clearCancelRequested()`) or when a new user message starts a turn.
   */
  private async applyCancelControl(): Promise<void> {
    await this.ctx.storage.put(CANCEL_KEY, true);
    console.log(`[chat] cancel requested session=${await this.sessionId()} clients=${this.clients.size}`);
    this.broadcast(JSON.stringify({ type: "cancel", status: "accepted", ts: Date.now() }));
  }

  /** Read-only poll for the running engine (spec §8). */
  async cancelRequested(): Promise<boolean> {
    return (await this.ctx.storage.get<boolean>(CANCEL_KEY)) === true;
  }

  /** Called by the engine once the stopped turn has finished unwinding. */
  async clearCancelRequested(): Promise<void> {
    await this.ctx.storage.delete(CANCEL_KEY);
  }

  /** Persist a chat Approve/Deny and broadcast an ack to every connected client. */
  private async applyHandoffControl(control: Record<string, unknown>): Promise<void> {
    if (control.action !== "approve" && control.action !== "deny") return;
    const action = control.action;
    await this.setHandoffDecision(action, "chat");
    console.log(`[chat] handoff decision=${action} session=${await this.sessionId()} clients=${this.clients.size}`);
    this.broadcast(JSON.stringify({ type: "handoff", status: "decided", action, ts: Date.now() }));
  }

  /**
   * Human-in-the-loop decision mailbox. A chat Approve/Deny writes a decision;
   * the engine's browser handoff polls `getHandoffDecision` (read-and-clear)
   * in parallel with Cloudflare's native `Cloudflare.handoffComplete` event —
   * whichever resolves first wins the race.
   */
  async setHandoffDecision(action: "approve" | "deny", source = "chat"): Promise<void> {
    await this.ctx.storage.put(HANDOFF_KEY, { action, at: Date.now(), source } satisfies HandoffDecision);
  }

  async getHandoffDecision(): Promise<HandoffDecision | undefined> {
    const stored = await this.ctx.storage.get<HandoffDecision>(HANDOFF_KEY);
    if (!stored) return undefined;
    // Read-and-clear: a decision is consumed exactly once, so a stale answer
    // from an earlier handoff can never auto-trigger the next one.
    await this.ctx.storage.delete(HANDOFF_KEY);
    return stored;
  }

  async clearHandoffDecision(): Promise<void> {
    await this.ctx.storage.delete(HANDOFF_KEY);
  }

  /** Hibernation event: an inbound client message arrived on a hibernated socket. */
  async webSocketMessage(_ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    this.handleInbound(message instanceof ArrayBuffer ? Buffer.from(message).toString("utf8") : String(message));
  }

  /** Hibernation event: a socket closed (auto-dereferenced from ctx.getWebSockets()). */
  async webSocketClose(ws: WebSocket, _code: number, _reason: string, _wasClean: boolean): Promise<void> {
    this.clients.delete(ws);
  }

  async send(msg: {
    type?: string;
    text?: string;
    media?: MediaAttachment[];
    messageId?: string;
    [k: string]: unknown;
  }): Promise<void> {
    const type = msg.type ?? "message";
    const isMessage = type === "message";
    console.log(`[chat] send type=${type} ${isMessage ? `text="${(msg.text ?? "").slice(0, 80)}"` : ""} session=${await this.sessionId()} clients=${this.clients.size}`);

    if (isMessage) {
      const stored: ChatMessage = {
        messageId: msg.messageId ?? crypto.randomUUID(),
        role: "assistant",
        text: msg.text ?? "",
        media: msg.media,
        ...(msg.stoppedByUser === true ? { stoppedByUser: true } : {}),
        ts: Date.now(),
      };
      await this.store(stored);
      const payload = JSON.stringify({ type, ...stored });
      this.broadcast(payload);
      return;
    }

    // Tool cards are persisted (so they survive refresh) but live-broadcast so
    // the current run still updates in place. Other progressive events
    // (status / stream delta / complete) are broadcast WITHOUT persistence —
    // only final messages and tool cards land in session storage.
    if (type === "tool") {
      if (typeof msg.id === "string" && msg.id) {
        await this.storeTool({
          id: msg.id,
          name: typeof msg.name === "string" ? msg.name : "tool",
          args: msg.args as Record<string, unknown> | undefined,
          status: msg.status === "error" ? "error" : msg.status === "ok" ? "ok" : "running",
          summary: typeof msg.summary === "string" ? msg.summary : undefined,
          error: typeof msg.error === "string" ? msg.error : undefined,
          ts: Date.now(),
        });
      }
    }

    const payload = JSON.stringify({ type, ...msg, messageId: msg.messageId ?? crypto.randomUUID() });
    this.broadcast(payload);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    const session = url.searchParams.get("session");
    if (session) await this.rememberSession(session);

    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];

      // Hibernation-safe accept: the runtime keeps this socket connected even if
      // the DO is evicted, and delivers events via webSocketMessage/Close.
      this.ctx.acceptWebSocket(server);
      this.clients.add(server);

      const hist = await this.history();
      const tools = await this.tools();
      server.send(JSON.stringify({ type: "history", messages: hist, tools }));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === "POST" && url.pathname.endsWith("/message")) {
      const body = (await request.json().catch(() => null)) as { text?: unknown; media?: unknown } | null;
      const text = typeof body?.text === "string" ? body.text : "";
      // Same normalization as the WS frame path — a chat message can carry
      // attachments alongside its text.
      const media = Array.isArray(body?.media)
        ? (body.media as Array<Record<string, unknown>>)
            .filter((m) => !!m && typeof m === "object" && typeof m.url === "string")
            .map((m) => ({
              ...m,
              kind: (m.kind as MediaAttachment["kind"]) ?? undefined,
              url: m.url as string,
            })) as MediaAttachment[]
        : undefined;
      const ok = await this.ingest(text, media);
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
