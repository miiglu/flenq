import { useCallback, useEffect, useRef, useState } from "react";
import { startHeartbeat } from "~/components/editor/heartbeat";

// Public chat runtime — WS helpers + the chat-session state machine shared by the
// standalone page and (later) the embed widget. Mirrors ChatPanel's frame protocol
// with the engine's per-session ChatSession DO (apps/engine/src/durable/chat-session.ts).

export type ChatMedia = {
  url: string;
  key?: string;
  contentType?: string;
  kind?: "image" | "audio" | "video" | "voice" | "file";
  name?: string;
  size?: number;
  durationMs?: number;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string;
  error?: string;
  media?: ChatMedia[];
  stoppedByUser?: boolean;
};

export type ToolCard = {
  id: string;
  name: string;
  args?: Record<string, unknown>;
  status: "running" | "ok" | "error";
  summary?: string;
  error?: string;
  at?: string;
};

const env = import.meta.env as Record<string, string | undefined>;
const API_URL = env["VITE_API_URL"] ?? "";
const ENGINE_URL = env["VITE_ENGINE_URL"] ?? "";

function toWsBase(base: string): string {
  try {
    const u = new URL(base);
    return `${u.protocol === "https:" ? "wss:" : "ws:"}//${u.host}`;
  } catch {
    return "";
  }
}

/** API origin (media uploads, chat HTTP fallback, page config). */
export function apiBase(): string {
  const b = (API_URL || "").replace(/\/$/, "");
  return b || "";
}

/** Engine origin — owns the ChatSession DO + the `/media` proxy. */
export function engineBase(): string {
  const b = (ENGINE_URL || "").replace(/\/$/, "");
  if (b) return b;
  if (API_URL) return API_URL.replace("-api-", "-engine-").replace(/\/$/, "");
  return "";
}

/** Absolute media URL for a possibly-relative engine `/media/{key}` ref. */
export function resolveMediaUrl(url: string): string {
  if (!url || /^(https?:)?\/\//.test(url) || /^(data|blob):/i.test(url)) return url;
  const base = engineBase();
  if (!base) return url;
  return `${base}${url.startsWith("/") ? "" : "/"}${url}`;
}

/** WS URL straight to the engine host (the API multi-hop proxy does not survive). */
export function chatWsUrl(sessionId: string): string {
  const engine = engineBase();
  const base = engine || apiBase();
  const u = toWsBase(base);
  if (!u) return "";
  return `${u}/chat/${encodeURIComponent(sessionId)}?session=${encodeURIComponent(sessionId)}`;
}

// ── Public page API (anonymous). Deliberately NOT `apiFetch` from `~/lib/api`:
// that helper always attaches `x-user-id`/`x-user-role` from the dev user. The
// chat page is white-label + anonymous — identity is the `flenq_visitor` cookie
// (spec §4.1), so these use plain fetch with `credentials: "include"`.
//
// Same-origin in LOCAL DEV via the Vite dev proxy (`/chat/pages…` → API), so the
// cookie stays first-party while developing (dev host = `localhost`, API =
// `workers.dev` → cross-site → Lax cookies never sent). PRODUCTION is untouched:
// the page and the API are same-site under `workers.dev` (or the same custom
// domain), so the absolute-URL fetch already carries the cookie. WS + media go
// to the engine host directly and involve no cookies.

export type PublicPageView = {
  id: string;
  published: boolean;
  visibility: string;
  name?: string;
  greeting?: string;
  suggestedPrompts: string[];
  config: Record<string, unknown>;
};

export type ConversationView = {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
  sessionId: string;
};

async function publicFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  // Dev: same-origin through the Vite dev proxy, so the `flenq_visitor` cookie
  // stays first-party (a SameSite=Lax cookie is never sent on a cross-SITE
  // fetch — in dev the page host is `localhost`, the API is `workers.dev`).
  // Prod: keep the absolutely-unchanged behavior — the API origin directly —
  // both are same-site under `workers.dev`, so the cookie rides along there.
  const url = import.meta.env.DEV ? path : (apiBase() ? `${apiBase()}${path}` : path);
  const res = await fetch(url, { ...init, credentials: "include" });
  const text = await res.text().catch(() => "");
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const msg = (data as { error?: string } | null)?.error;
    throw new Error(msg || `Request failed ${res.status}`);
  }
  return data as T;
}

/** Public page view for `/chat/<pageId>` (drafts readable so builders can preview). */
export function fetchPublicPage(pageId: string): Promise<PublicPageView> {
  return publicFetch<PublicPageView>(`/chat/pages/${encodeURIComponent(pageId)}`);
}

/** The visitor's thread list for the sidebar (cookie-gated). */
export function listConversations(pageId: string): Promise<ConversationView[]> {
  return publicFetch<ConversationView[]>(`/chat/pages/${encodeURIComponent(pageId)}/conversations`);
}

/** Open a new thread + provision its deploy instance; returns the ws sessionId. */
export function createConversation(pageId: string): Promise<{ conversation: ConversationView; sessionId: string }> {
  return publicFetch(`/chat/pages/${encodeURIComponent(pageId)}/conversations`, { method: "POST" });
}

function roleOf(d: { role?: unknown; sender?: unknown }): ChatMessage["role"] {
  const r = String(d.role ?? d.sender ?? "");
  return r === "assistant" || r === "bot" ? "assistant" : "user";
}

// Same values as ChatPanel (apps/web/app/components/editor/ChatPanel.tsx).
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 15000;

export function useChatSession(sessionId: string | null) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [live, setLive] = useState<{ id: string; text: string } | null>(null);
  const [liveView, setLiveView] = useState<{ url: string; targetId?: string; mode?: string } | null>(null);
  const [thinking, setThinking] = useState(false);
  const [reasoning, setReasoning] = useState("");
  const [tools, setTools] = useState<ToolCard[]>([]);
  const [connected, setConnected] = useState(false);
  const [running, setRunning] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttempt = useRef(0);
  const reconnectTimer = useRef<number | null>(null);
  const [reconnectKey, setReconnectKey] = useState(0);
  const heartbeatStop = useRef<(() => void) | null>(null);
  const liveTextRef = useRef("");
  // The session id the CURRENTLY OPEN socket targets (changes when we switch
  // conversations, while wsRef may still be a closing/old socket).
  const socketSessionRef = useRef<string | null>(null);
  // Messages typed before the socket to their session opened (e.g. the very first
  // message of a freshly-minted conversation). Flushed over wss once connected —
  // messages NEVER traverse the API; the engine socket is the only channel.
  const pendingRef = useRef<{ text: string; sid: string; at: number }[]>([]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  // The thread scrolls WITH the page (no inner scrollbar) — the composer is the
  // last element, so reaching the page bottom shows the latest messages.
  useEffect(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  }, [messages, live, thinking, reasoning]);

  // Switching conversations swaps the session — clear the old thread's state so
  // the next `history` broadcast rebuilds the correct conversation.
  useEffect(() => {
    setMessages([]);
    setLive(null);
    setLiveView(null);
    setThinking(false);
    setReasoning("");
    setTools([]);
    setRunning(false);
    liveTextRef.current = "";
  }, [sessionId]);

  // Connect (or reconnect) the WS for live history + push. Identical structure
  // to ChatPanel: a fresh socket on every (re)connect (reconnectKey re-runs the
  // effect, cleanup closes the previous socket), heartbeat on open, exponential
  // backoff on close.
  useEffect(() => {
    if (!sessionId) {
      setConnected(false);
      return;
    }
    let closed = false;
    const url = chatWsUrl(sessionId);
    socketSessionRef.current = sessionId;

    let ws: WebSocket | null = null;
    const open = () => {
      try {
        ws = new WebSocket(url);
        wsRef.current = ws;
      } catch {
        setConnected(false);
        return;
      }

      const drainPending = (ws: WebSocket) => {
        const target = socketSessionRef.current;
        const now = Date.now();
        const remaining: { text: string; sid: string; at: number }[] = [];
        for (const p of pendingRef.current) {
          if (p.sid !== target) {
            remaining.push(p);
            continue;
          }
          if (now - p.at > 45000) {
            setError("Couldn't connect to the chat server — reconnect is still retrying.");
            continue;
          }
          try {
            ws.send(JSON.stringify({ text: p.text }));
          } catch {
            remaining.push(p);
          }
        }
        pendingRef.current = remaining;
      };

      ws.onopen = () => {
        if (closed) return;
        reconnectAttempt.current = 0;
        setConnected(true);
        setError(null);
        heartbeatStop.current?.();
        heartbeatStop.current = startHeartbeat(ws);
        if (ws) drainPending(ws);
      };
      ws.onerror = () => {
        if (closed) return;
        setConnected(false);
      };
      ws.onclose = () => {
        if (closed) return;
        setConnected(false);
        heartbeatStop.current?.();
        heartbeatStop.current = null;
        // Schedule a reconnect with backoff (capped). The next render's effect
        // run establishes a fresh socket and re-syncs history.
        const attempt = reconnectAttempt.current;
        const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempt, RECONNECT_MAX_MS);
        reconnectAttempt.current = attempt + 1;
        if (reconnectTimer.current) window.clearTimeout(reconnectTimer.current);
        reconnectTimer.current = window.setTimeout(() => {
          if (!closed) setReconnectKey((k) => k + 1);
        }, delay);
      };
      ws.onmessage = (ev) => {
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(String(ev.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        const t = data.type;
        if (t === "browser") {
          // Engine live-view minting: `{ type: "browser", url, targetId, mode,
          // expiresInMs }`. A url present means a Live View is available for the
          // visitor to watch; the page lays out around it.
          const url = typeof data.url === "string" && data.url ? data.url : "";
          if (url) {
            setLiveView({
              url,
              targetId: typeof data.targetId === "string" ? data.targetId : undefined,
              mode: typeof data.mode === "string" ? data.mode : undefined,
            });
          }
          return;
        }
        if (t === "history") {
          const hist = (data.messages ?? []) as Array<{ text?: unknown; messageId?: unknown; ts?: number; timestamp?: string; sender?: string; role?: string; stoppedByUser?: boolean }>;
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => `${m.role}:${m.text}`));
            const add = hist
              .filter((m) => typeof m.text === "string" && m.text && !seen.has(`${roleOf(m)}:${m.text}`))
              .map((m, i) => ({
                id: `h-${m.messageId ?? i}`,
                role: roleOf(m),
                text: String(m.text),
                at: m.timestamp ?? (m.ts ? new Date(m.ts).toISOString() : new Date().toISOString()),
                ...(m.stoppedByUser ? { stoppedByUser: true } : {}),
              }));
            return add.length ? [...prev, ...add] : prev;
          });
          // Persisted tool cards (spec §4.5): the DO replays the last run's tool
          // trail here so cards survive a refresh, exactly as the live `tool`
          // frames drive them while a run is in progress. `at` pins each card on
          // the timeline so the thread renders it where it was called (see
          // FlenqChat's merged timeline).
          if (Array.isArray(data.tools)) {
            setTools(
              (data.tools as Array<Record<string, unknown>>).map((t) => {
                const id = String(t.id ?? "");
                if (!id) return null as unknown as ToolCard;
                const storedTs = typeof t.ts === "number" ? t.ts : typeof t.ts === "string" ? Number(t.ts) : NaN;
                const status = String(t.status ?? "");
                return {
                  id,
                  name: String(t.name ?? "tool"),
                  args: t.args as Record<string, unknown> | undefined,
                  status: status === "error" ? "error" : status === "ok" ? "ok" : "running",
                  summary: typeof t.summary === "string" ? t.summary : undefined,
                  error: typeof t.error === "string" ? t.error : undefined,
                  at: typeof t.at === "string" ? t.at : Number.isFinite(storedTs) ? new Date(storedTs).toISOString() : undefined,
                };
              }).filter((t): t is ToolCard => !!t),
            );
          }
          return;
        }
        if (t === "status") {
          if (data.status === "thinking") {
            setThinking(true);
            setRunning(true);
          } else if (data.status === "complete" || data.status === "truncated") {
            setThinking(false);
            setRunning(false);
          }
          return;
        }
        if (t === "cancel") {
          if (data.status === "complete") {
            setThinking(false);
            setRunning(false);
          }
          return;
        }
        if (t === "tool") {
          const id = String(data.id ?? "");
          if (!id) return;
          setTools((prev) => {
            const card: ToolCard = {
              id,
              name: String(data.name ?? "tool"),
              args: data.args as Record<string, unknown> | undefined,
              status: data.status === "error" ? "error" : data.status === "ok" ? "ok" : "running",
              summary: typeof data.summary === "string" ? data.summary : undefined,
              error: typeof data.error === "string" ? data.error : undefined,
              at: typeof data.at === "string" ? data.at : new Date().toISOString(),
            };
            return prev.some((c) => c.id === id) ? prev.map((c) => (c.id === id ? card : c)) : [...prev, card];
          });
          return;
        }
        if (t === "reasoning") {
          const delta = typeof data.delta === "string" ? data.delta : "";
          if (delta) setReasoning((prev) => prev + delta);
          return;
        }
        if (t === "stream") {
          const delta = typeof data.delta === "string" ? data.delta : "";
          if (delta) {
            liveTextRef.current += delta;
            setLive((prev) => ({ id: prev?.id ?? String(data.messageId ?? "live"), text: (prev?.text ?? "") + delta }));
          }
          return;
        }
        if (t === "message") {
          const text = data.text;
          if (typeof text === "string" && text) {
            const role = roleOf(data as { role?: unknown; sender?: unknown });
            const ts = data.ts as number | undefined;
            const timestamp = (typeof data.timestamp === "string" ? data.timestamp : undefined) ?? (ts ? new Date(ts).toISOString() : new Date().toISOString());
            const mid = String(data.messageId ?? "");
            const media = Array.isArray(data.media) ? (data.media as ChatMedia[]) : [];
            const stopped = data.stoppedByUser === true;
            setMessages((prev) => {
              if (prev.some((m) => m.role === role && m.text === text)) {
                return prev.map((m) => (m.role === role && m.text === text && (media.length || stopped) ? { ...m, media: media.length ? media : m.media, ...(stopped ? { stoppedByUser: true } : {}) } : m));
              }
              return [...prev, { id: `m-${Date.now()}-${mid}`, role, text, at: timestamp, media: media.length ? media : undefined, ...(stopped ? { stoppedByUser: true } : {}) }];
            });
            setLive(null);
            liveTextRef.current = "";
            setThinking(false);
            setReasoning("");
            if (role === "assistant") setRunning(false);
          }
          return;
        }
      };
    };
    open();

    return () => {
      closed = true;
      wsRef.current = null;
      heartbeatStop.current?.();
      heartbeatStop.current = null;
      if (reconnectTimer.current) window.clearTimeout(reconnectTimer.current);
      try {
        ws?.close();
      } catch {}
    };
  }, [sessionId, reconnectKey]);

  // Messages ONLY ever ride the engine-direct socket (same as ChatPanel). An
  // open socket to the current session sends immediately; a not-yet-open socket
  // (first message of a freshly-minted conversation) queues as pending and is
  // flushed in `onopen`. There is deliberately NO HTTP message path.
  const send = useCallback(
    (text: string, overrideSid?: string) => {
      const value = text.trim();
      // A conversation minted in the same tick passes its session id explicitly;
      // the socket to it is still opening, so the message queues until it opens.
      const sid = overrideSid && overrideSid !== sessionId ? overrideSid : sessionId;
      if (!value || !sid) return;
      if (running && !overrideSid) return;
      setError(null);
      setReasoning("");
      // Tool cards from the current thread PERSIST across messages (spec §4.5):
      // the DO holds them in storage and replays them on reconnect, and the next
      // run's `tool` frames upsert in place by id. The old clear-on-send here was
      // what made cards vanish after the next message. They only reset when the
      // conversation itself changes (see the sessionId effect).
      setMessages((prev) => [...prev, { id: `opt-${Date.now()}`, role: "user", text: value, at: new Date().toISOString() }]);
      liveTextRef.current = "";

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && socketSessionRef.current === sid) {
        setRunning(true);
        try {
          ws.send(JSON.stringify({ text: value }));
          return;
        } catch {
          // queue below
        }
      }
      pendingRef.current.push({ text: value, sid, at: Date.now() });
    },
    [sessionId, running],
  );

  const stop = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ kind: "cancel" }));
  }, []);

  return { messages, live, liveView, thinking, reasoning, tools, connected, running, sending, error, send, stop, scrollRef };
}