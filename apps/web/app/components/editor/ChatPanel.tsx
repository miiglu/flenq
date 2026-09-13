import { useCallback, useEffect, useRef, useState } from "react";
import { Button, InlineLoading, InlineNotification, Tile, Tag } from "@carbon/react";
import { Send, Stop, Chat, Renew, Warning, Copy, Checkmark, Share, Document, Download, Attachment, Close, ErrorOutline, Launch } from "@carbon/icons-react";
import { currentUser } from "~/lib/auth";
import { FormattedText } from "./FormattedText";
import { startHeartbeat } from "./heartbeat";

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
  /** Spec §8 — the assistant reply was stopped by the user; text is a partial. */
  stoppedByUser?: boolean;
};

// An attachment being uploaded before it's attached to a send. Mirrors the
// server MediaAttachment (packages/shared §1) once `status` is "done".
export type PendingDraft = {
  id: string;
  name: string;
  contentType: string;
  size: number;
  status: "uploading" | "done" | "error";
  preview?: string;
  url?: string;
  key?: string;
  kind?: ChatMedia["kind"];
  error?: string;
};

export type ToolCard = {
  id: string;
  name: string;
  args?: Record<string, unknown>;
  status: "running" | "ok" | "error";
  summary?: string;
  error?: string;
};

export type HandoffState = {
  instructions?: string;
  decided?: "approve" | "deny";
  completing?: boolean;
};

type Props = {
  sessionId: string | null;
  hasWebChat: boolean;
  instanceId: string | null;
  runError: string | null;
  livePageUrl?: string | null;
};

// Deployed chat page strip: once the header Deploy has published the page, the
// panel links straight to yourapp/chat/<pageId> so the builder can open it.
function LivePageBar({ livePageUrl, compact }: { livePageUrl: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const fullUrl = `${window.location.origin}${livePageUrl}`;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        padding: compact ? "0 0.25rem 0.5rem" : "0.5rem 0.75rem",
        background: "var(--cds-layer-01)",
        borderBottom: compact ? "none" : "1px solid var(--cds-border-subtle-01)",
        flexWrap: "wrap",
        fontSize: "0.75rem",
      }}
    >
      <Tag type="green" size="sm">
        Live
      </Tag>
      <span style={{ color: "var(--cds-text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, fontFamily: "monospace" }}>{fullUrl}</span>
      <div style={{ display: "flex", gap: "0.25rem", alignItems: "center", flexShrink: 0 }}>
        <Button kind="primary" size="sm" renderIcon={Launch} onClick={() => window.open(fullUrl, "_blank", "noopener")}>
          Open chat page
        </Button>
        {copied ? (
          <Button kind="ghost" size="sm" renderIcon={Checkmark} disabled>
            Copied
          </Button>
        ) : (
          <Button
            kind="ghost"
            size="sm"
            renderIcon={Copy}
            onClick={() => {
              void navigator.clipboard?.writeText(fullUrl).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            Copy
          </Button>
        )}
      </div>
    </div>
  );
}

// HTTP fallback goes through the API worker (VITE_API_URL). The live WebSocket
// must connect DIRECTLY to the engine worker (VITE_ENGINE_URL) that hosts the
// ChatSession DO. Proxying the WS upgrade through the API worker (browser -> API
// -> engine -> DO) returns a 101 but the socket is immediately canceled, so DO
// broadcasts never reach the browser.
const env = import.meta.env as Record<string, string | undefined>;
const API_URL = env["VITE_API_URL"] ?? "";
const ENGINE_URL = env["VITE_ENGINE_URL"] ?? "";

function chatBase(): string {
  if (API_URL) return API_URL.replace(/\/$/, "");
  return "";
}
// Resolve a base URL to a wss URL rooted at the same host, for WS connections.
function toWsBase(base: string): string {
  try {
    const u = new URL(base);
    const proto = u.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${u.host}`;
  } catch {
    return "";
  }
}
// The engine host owns the ChatSession DO. Derive it from the API host when not
// explicitly configured: flenq-api-{stage} -> flenq-engine-{stage}.
function engineBase(): string {
  if (ENGINE_URL) return ENGINE_URL.replace(/\/$/, "");
  if (API_URL) return API_URL.replace("-api-", "-engine-").replace(/\/$/, "");
  return "";
}
// Engine media is stored under a relative `/media/{key}` proxy path; the engine
// worker (which owns R2) serves it. Prefix relative refs with the engine host —
// the page origin does not host /media — so uploaded + produced attachments render.
function resolveMediaUrl(url: string): string {
  if (!url || /^(https?:)?\/\//.test(url) || /^(data|blob):/i.test(url)) return url;
  const base = engineBase();
  if (!base) return url;
  return `${base}${url.startsWith("/") ? "" : "/"}${url}`;
}
function chatWsUrl(sessionId: string): string {
  // Prefer the engine host (owns the ChatSession DO) to avoid the broken multi-hop proxy.
  const engine = engineBase();
  if (engine) {
    const u = toWsBase(engine);
    if (u) {
      return `${u}/chat/${encodeURIComponent(sessionId)}?session=${encodeURIComponent(sessionId)}`;
    }
  }
  const api = chatBase();
  if (api) {
    const u = toWsBase(api);
    if (u) {
      return `${u}/chat/${encodeURIComponent(sessionId)}?session=${encodeURIComponent(sessionId)}`;
    }
  }
  const proto = typeof window !== "undefined" && window.location.protocol === "https:" ? "wss:" : "ws:";
  const host = typeof window !== "undefined" ? window.location.host : "localhost:8789";
  return `${proto}//${host}/chat/${encodeURIComponent(sessionId)}?session=${encodeURIComponent(sessionId)}`;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function humanize(name: string): string {
  const known: Record<string, string> = {
    browser: "Browser",
    http_request: "HTTP request",
    web_search: "Web search",
    data_store: "Data store",
  };
  if (known[name]) return known[name];
  return name.replace(/[_-]+/g, " ").replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1));
}

function kindFromType(contentType: string): ChatMedia["kind"] {
  const ct = contentType.toLowerCase();
  if (ct.startsWith("image/")) return "image";
  if (ct.startsWith("audio/")) return "audio";
  if (ct.startsWith("video/")) return "video";
  return "file";
}

function ToolCardView({ card }: { card: ToolCard }) {
  const [expanded, setExpanded] = useState(false);
  const action = typeof card.args?.action === "string" ? card.args.action : "";
  const label = `${humanize(card.name)}${action ? ` · ${humanize(action)}` : ""}`;
  const ok = card.status === "ok";
  const err = card.status === "error";
  return (
    <div style={{ alignSelf: "flex-start", maxWidth: "92%", minWidth: 0, display: "flex", flexDirection: "column", gap: "0.25rem" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          padding: "0.35rem 0.6rem",
          borderRadius: 8,
          background: "var(--cds-layer-02)",
          border: `1px solid ${err ? "var(--cds-border-subtle-01)" : "var(--cds-border-subtle-01)"}`,
          fontSize: "0.8rem",
          cursor: card.args && Object.keys(card.args).length ? "pointer" : "default",
        }}
        onClick={() => card.args && setExpanded((v) => !v)}
        title={card.args && Object.keys(card.args).length ? "Click to toggle call arguments" : undefined}
      >
        {err ? (
          <Warning size={14} style={{ flexShrink: 0 }} />
        ) : ok ? (
          <Checkmark size={14} color="var(--cds-support-success)" style={{ flexShrink: 0 }} />
        ) : (
          <InlineLoading status="active" />
        )}
        <span style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{label}</span>
        <span
          style={{
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            color: err ? "var(--cds-text-error)" : "var(--cds-text-secondary)",
            fontSize: "0.75rem",
          }}
        >
          {err ? card.error ?? "Failed" : ok ? card.summary ?? "Done" : card.summary ?? "Running…"}
        </span>
      </div>
      {expanded && card.args && (
        <pre
          style={{
            margin: 0,
            padding: "0.5rem 0.6rem",
            borderRadius: 8,
            background: "var(--cds-layer-01)",
            border: "1px solid var(--cds-border-subtle-01)",
            fontSize: "0.7rem",
            lineHeight: 1.5,
            overflowX: "auto",
            maxWidth: "100%",
            color: "var(--cds-text-secondary)",
          }}
        >
          {JSON.stringify(card.args, null, 2)}
        </pre>
      )}
    </div>
  );
}

// Live chain-of-thought as a compact card (mirrors the tool cards): spinner
// while the model is thinking, green checkmark when the answer lands, and the
// trace hidden behind a click — so reasoning never renders as loose text with a
// cursor, it reads as a UI element like every other activity in the panel.
function ReasoningCardView({ reasoning, active }: { reasoning: string; active: boolean }) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    setOpen(active);
  }, [active]);
  return (
    <div style={{ alignSelf: "flex-start", maxWidth: "92%", minWidth: 0, display: "flex", flexDirection: "column", gap: "0.25rem", width: "min(92%, 560px)" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          padding: "0.35rem 0.6rem",
          borderRadius: 8,
          background: "var(--cds-layer-02)",
          border: "1px solid var(--cds-border-subtle-01)",
          fontSize: "0.8rem",
          cursor: "pointer",
        }}
        onClick={() => setOpen((v) => !v)}
        title={open ? "Hide reasoning" : "Show reasoning"}
      >
        {active ? (
          <InlineLoading status="active" />
        ) : (
          <Checkmark size={14} color="var(--cds-support-success)" style={{ flexShrink: 0 }} />
        )}
        <span style={{ fontWeight: 600, whiteSpace: "nowrap" }}>Reasoning</span>
        <span
          style={{
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            color: "var(--cds-text-secondary)",
            fontSize: "0.75rem",
          }}
        >
          {active ? "Thinking…" : "Done"}
        </span>
      </div>
      {open && reasoning && (
        <div
          style={{
            padding: "0.5rem 0.6rem",
            borderRadius: 8,
            background: "var(--cds-layer-01)",
            border: "1px solid var(--cds-border-subtle-01)",
            fontSize: "0.76rem",
            lineHeight: 1.5,
            color: "var(--cds-text-secondary)",
            fontStyle: "italic",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          {reasoning}
        </div>
      )}
    </div>
  );
}

// Resolve the bubble role from a history/broadcast entry. History items carry an
// explicit `role`; older broadcasts lack it and fall back to `sender`.
function roleOf(m: { role?: string; sender?: string }): "user" | "assistant" {
  if (m.sender === "User") return "user";
  if (m.role === "user") return "user";
  return "assistant";
}

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 15000;

export function ChatPanel({ sessionId, hasWebChat, instanceId, runError, livePageUrl }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<PendingDraft[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileCache = useRef<Map<string, File>>(new Map());
  const [connected, setConnected] = useState(false);
  const [thinking, setThinking] = useState<string | null>(null);
  const [live, setLive] = useState<{ id: string; text: string } | null>(null);
  // Mirror of the live bubble's text for handlers that run in stale closures.
  const liveTextRef = useRef("");
  const [reasoning, setReasoning] = useState("");
  const [reasoningComplete, setReasoningComplete] = useState(false);
  const [tools, setTools] = useState<ToolCard[]>([]);
  const [handoff, setHandoff] = useState<HandoffState | null>(null);
  // Send→Stop (spec §8): a turn is "running" from dispatch until its final
  // message lands (or a cancel completes) — the composer swaps Send for Stop.
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // Messages typed while a turn runs are queued and auto-sent on completion.
  const queued = useRef<Array<{ text: string; media: ChatMedia[] }>>([]);
  const [queuedCount, setQueuedCount] = useState(0);
  const [reconnectKey, setReconnectKey] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttempt = useRef(0);
  const reconnectTimer = useRef<number | null>(null);
  const heartbeatStop = useRef<(() => void) | null>(null);

  const scrollToBottom = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, live, thinking, reasoning, scrollToBottom]);

  // Connect (or reconnect) the WS for live history + push. Connects directly to
  // the engine worker's /chat/:session. When the DO sleeps/hibernates the socket
  // may close; we auto-reconnect with exponential backoff instead of staying
  // stuck "offline" until the user reopens the panel.
  useEffect(() => {
    if (!sessionId || !hasWebChat) {
      setConnected(false);
      return;
    }
    let closed = false;
    const url = chatWsUrl(sessionId);

    let ws: WebSocket | null = null;
    const open = () => {
      try {
        ws = new WebSocket(url);
        wsRef.current = ws;
      } catch {
        setConnected(false);
        return;
      }

      ws.onopen = () => {
        if (closed) return;
        reconnectAttempt.current = 0;
        setConnected(true);
        setSendError(null);
        heartbeatStop.current?.();
        heartbeatStop.current = startHeartbeat(ws);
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
        try {
          const raw = String(ev.data);
          const data = JSON.parse(raw) as Record<string, unknown>;
          const t = (data as { type?: string }).type;
          if (t === "history") {
            const hist = ((data as { messages?: unknown }).messages ?? []) as Array<{ text?: string; messageId?: string; ts?: number; timestamp?: string; sender?: string; role?: string; stoppedByUser?: boolean }>;
            if (hist.length) {
              setMessages((prev) => {
                const byText = new Set(prev.map((m) => `${m.role}:${m.text}`));
                const add = hist
                  .filter((m) => m.text && !byText.has(`${roleOf(m)}:${m.text}`))
                  .map((m, i) => ({
                    id: `h-${m.messageId ?? i}-${m.ts ?? m.timestamp ?? i}`,
                    role: roleOf(m),
                    text: String(m.text),
                    at: m.timestamp ?? (m.ts ? new Date(m.ts).toISOString() : new Date().toISOString()),
                    ...(m.stoppedByUser ? { stoppedByUser: true } : {}),
                  }));
                return add.length ? [...prev, ...add] : prev;
              });
            }
            return;
          }
          // Human-in-the-loop handoff: chat-side Approve/Deny card mirror.
          if (t === "handoff") {
            const status = String((data as { status?: unknown }).status ?? "");
            if (status === "started") {
              setHandoff({ instructions: String((data as { instructions?: unknown }).instructions ?? "") || undefined });
            } else if (status === "decided") {
              const action = (data as { action?: unknown }).action === "deny" ? "deny" : "approve";
              setHandoff((prev) => (prev ? { ...prev, decided: action } : { decided: action }));
            } else if (status === "complete") {
              setHandoff((prev) =>
                prev ? { ...prev, decided: (data as { success?: unknown }).success === false ? "deny" : "approve", completing: true } : prev,
              );
            }
            return;
          }
          // Flenqing status: reasoning about a question.
          if (t === "status") {
            const status = String((data as { status?: unknown }).status ?? "");
            if (status === "thinking") {
              setThinking("Flenqing…");
              setRunning(true);
            } else if (status === "complete" || status === "truncated") {
              setThinking(null);
              // Agent finished its loop. For flows with a chat_output the final
              // message lands right after; for flows without one this is the
              // turn end — either way the composer unlocks (Send→Stop on next).
              setRunning(false);
            }
            return;
          }
          // Send→Stop (spec §8): `accepted` flips the Stop button to a spinner
          // (the engine picked the cancel up); `complete` means the turn
          // stopped — keep whatever was streamed and unlock the composer.
          if (t === "cancel") {
            const status = String((data as { status?: unknown }).status ?? "");
            if (status === "accepted") {
              setCancelling(true);
            } else if (status === "complete") {
              setCancelling(false);
              setThinking(null);
              setRunning(false);
            }
            return;
          }
          // Tool-card events from the agent executor: `running` then `ok`/`error`.
          if (t === "tool") {
            const id = String((data as { id?: unknown }).id ?? "");
            const name = String((data as { name?: unknown }).name ?? "tool");
            const status = String((data as { status?: unknown }).status ?? "running");
            if (!id) return;
            setTools((prev) => {
              const existing = prev.some((c) => c.id === id);
              const card: ToolCard = {
                id,
                name,
                args: (data as { args?: Record<string, unknown> }).args,
                status: status === "error" ? "error" : status === "ok" ? "ok" : "running",
                summary: String((data as { summary?: unknown }).summary ?? "") || undefined,
                error: String((data as { error?: unknown }).error ?? "") || undefined,
              };
              if (existing) return prev.map((c) => (c.id === id ? card : c));
              return [...prev, card];
            });
            return;
          }
          // Live reasoning (chain-of-thought): accumulate into a faded block
          // pinned above the current answer bubble.
          if (t === "reasoning") {
            const delta = String((data as { delta?: unknown }).delta ?? "");
            if (delta) {
              setReasoningComplete(false);
              setReasoning((prev) => prev + delta);
            }
            return;
          }
          // Live streaming answer deltas: append to the in-progress assistant bubble.
          if (t === "stream") {
            const delta = String((data as { delta?: unknown }).delta ?? "");
            const id = String((data as { messageId?: unknown }).messageId ?? "live");
            if (delta) {
              liveTextRef.current += delta;
              setLive((prev) => ({ id: prev?.id ?? id, text: (prev?.text ?? "") + delta }));
            }
            return;
          }
          // DO broadcasts { type:"message", messageId, text, role, media, ts } for
          // both assistant replies and user messages.
          const text = (data as { text?: unknown }).text;
          if (typeof text === "string" && text) {
            const role = roleOf(data as { role?: string; sender?: string });
            const ts = (data as { ts?: number; timestamp?: string }).ts;
            const timestamp = (data as { timestamp?: string }).timestamp ?? (ts ? new Date(ts).toISOString() : new Date().toISOString());
            const mid = String((data as { messageId?: string }).messageId ?? "");
            const media = (data as { media?: ChatMedia[] }).media ?? [];
            const stoppedByUser = (data as { stoppedByUser?: unknown }).stoppedByUser === true;
            setMessages((prev) => {
              if (prev.some((m) => m.role === role && m.text === text)) {
                // Re-broadcast of a bubble we already rendered (e.g. optimistic user) —
                // just make sure any media is attached.
                return prev.map((m) => (m.role === role && m.text === text && (media.length || stoppedByUser) ? { ...m, media: media.length ? media : m.media, ...(stoppedByUser ? { stoppedByUser: true } : {}) } : m));
              }
              return [...prev, { id: `m-${Date.now()}-${mid}`, role, text, at: timestamp, media: media.length ? media : undefined, ...(stoppedByUser ? { stoppedByUser: true } : {}) }];
            });
            setLive(null);
            liveTextRef.current = "";
            setThinking(null);
            setReasoningComplete(true);
            // The assistant's final message ends the turn (user broadcasts don't).
            if (role === "assistant") {
              setRunning(false);
              setCancelling(false);
            }
          }
        } catch {
          // ignore malformed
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
  }, [sessionId, hasWebChat, reconnectKey]);

  const uploadMedia = useCallback(
    async (draft: PendingDraft) => {
      const file = fileCache.current.get(draft.id);
      if (!file || !sessionId) {
        setDrafts((prev) => prev.map((d) => (d.id === draft.id ? { ...d, status: "error", error: "Missing session" } : d)));
        return;
      }
      const base = chatBase();
      const url = base ? `${base}/media/upload?session=${encodeURIComponent(sessionId)}` : `/media/upload?session=${encodeURIComponent(sessionId)}`;
      const form = new FormData();
      form.append("file", file, draft.name);
      form.append("session", sessionId);
      if (draft.kind) form.append("kind", draft.kind);
      const user = (() => {
        try {
          return currentUser();
        } catch {
          return null;
        }
      })();
      const headers: Record<string, string> = {};
      if (user) {
        headers["x-user-id"] = user.id;
        headers["x-user-role"] = user.role;
      }
      try {
        const res = await fetch(url, { method: "POST", headers, body: form });
        const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!res.ok) {
          const msg = typeof payload?.error === "string" ? payload.error : `Upload failed ${res.status}`;
          throw new Error(msg);
        }
        if (typeof payload?.url !== "string") throw new Error("Upload returned no url");
        setDrafts((prev) =>
          prev.map((d) =>
            d.id === draft.id
              ? {
                  ...d,
                  status: "done",
                  url: payload.url as string,
                  key: typeof payload?.key === "string" ? (payload.key as string) : d.key,
                  kind: (payload?.kind as ChatMedia["kind"]) ?? d.kind,
                }
              : d,
          ),
        );
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setDrafts((prev) => prev.map((d) => (d.id === draft.id ? { ...d, status: "error", error: msg } : d)));
      }
    },
    [sessionId],
  );

  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const list = Array.from(files);
      if (!list.length || !sessionId) return;
      const seen = new Set(drafts.map((d) => `${d.name}\u0000${d.size}\u0000${d.contentType}`));
      const added: PendingDraft[] = [];
      for (const f of list) {
        if (!f.size) continue;
        const sig = `${f.name}\u0000${f.size}\u0000${f.type}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        const id = `d-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        fileCache.current.set(id, f);
        const kind = kindFromType(f.type || "application/octet-stream");
        added.push({
          id,
          name: f.name,
          contentType: f.type || "application/octet-stream",
          size: f.size,
          status: "uploading",
          kind,
          preview: kind === "image" ? URL.createObjectURL(f) : undefined,
        });
      }
      if (!added.length) return;
      setDrafts((prev) => [...prev, ...added]);
      for (const d of added) void uploadMedia(d);
    },
    [drafts, sessionId, uploadMedia],
  );

  const removeDraft = useCallback((id: string) => {
    setDrafts((prev) => {
      const gone = prev.find((d) => d.id === id);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return prev.filter((d) => d.id !== id);
    });
  }, []);

  const dispatch = useCallback(
    async (text: string, ready: ChatMedia[]) => {
      if (!sessionId) return;
      setSendError(null);
      setReasoning("");
      setReasoningComplete(false);
      setTools([]);
      setHandoff(null);
      const optimistic: ChatMessage = {
        id: `opt-${Date.now()}`,
        role: "user",
        text,
        at: new Date().toISOString(),
        media: ready.length ? ready : undefined,
      };
      setMessages((prev) => [...prev, optimistic]);
      setInput("");
      liveTextRef.current = "";

      // eslint-disable-next-line no-console
      console.log("[ChatPanel] send try", { sessionId, text: text.slice(0, 80), media: ready.length, wsOpen: wsRef.current?.readyState === WebSocket.OPEN });
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        setRunning(true);
        try {
          ws.send(JSON.stringify({ text, media: ready.length ? ready : undefined }));
          setSending(false);
          return;
        } catch (e) {
          console.error("[ChatPanel] ws send failed, fallback http", e);
        }
      }
      setRunning(false);

      // Fallback HTTP POST /chat/<session> → API proxies to engine DO → INBOUND_QUEUE.
      const base = chatBase();
      const url = base ? `${base}/chat/${encodeURIComponent(sessionId)}` : `/chat/${encodeURIComponent(sessionId)}`;
      // eslint-disable-next-line no-console
      console.log("[ChatPanel] send via http", { url, sessionId });
      const user = (() => {
        try {
          return currentUser();
        } catch {
          return null;
        }
      })();
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (user) {
        headers["x-user-id"] = user.id;
        headers["x-user-role"] = user.role;
      }
      try {
        setSending(true);
        const res = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify({ text, media: ready.length ? ready : undefined, sessionId, channel: "web-chat" }),
        });
        if (!res.ok) {
          const t = await res.text().catch(() => "");
          throw new Error(t || `Send failed ${res.status}`);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setSendError(msg);
        setMessages((prev) => prev.map((m) => (m.id === optimistic.id ? { ...m, error: msg } : m)));
      } finally {
        setSending(false);
      }
    },
    [sessionId],
  );

  // Send→Stop (spec §8): queue messages typed while a turn runs, dispatch when
  // the composer unlocks.
  const send = useCallback(() => {
    const text = input.trim();
    const ready = drafts
      .filter((d) => d.status === "done" && d.url)
      .map((d) => ({
        url: d.url as string,
        key: d.key,
        contentType: d.contentType,
        size: d.size,
        name: d.name,
        kind: d.kind,
      }));
    if ((!text && !ready.length) || drafts.some((d) => d.status === "uploading") || !sessionId) return;
    // Clear the drafts; on the queued path they're carried inside the queue entry.
    setDrafts((prev) => {
      for (const d of prev) if (d.preview) URL.revokeObjectURL(d.preview);
      return [];
    });
    if (running) {
      queued.current.push({ text, media: ready });
      setQueuedCount(queued.current.length);
      setInput("");
      return;
    }
    void dispatch(text, ready);
  }, [input, drafts, sessionId, running, dispatch]);

  // Auto-send the next queued message once the current turn completes.
  useEffect(() => {
    if (running) return;
    if (queued.current.length) {
      const next = queued.current.shift()!;
      setQueuedCount(queued.current.length);
      void dispatch(next.text, next.media);
    }
  }, [running, dispatch]);

  const stop = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setSendError("A live connection is required to stop the current run.");
      return;
    }
    ws.send(JSON.stringify({ kind: "cancel" }));
    setCancelling(true);
  }, []);

  const sendHandoffDecision = (action: "approve" | "deny") => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ kind: "handoff", action }));
    setHandoff((prev) => ({ ...(prev ?? {}), decided: action, completing: true }));
  };

  const clearChat = useCallback(() => {
    setMessages([]);
    setLive(null);
    liveTextRef.current = "";
    setThinking(null);
    setReasoning("");
    setTools([]);
    setHandoff(null);
    setRunning(false);
    setCancelling(false);
    queued.current = [];
    setQueuedCount(0);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  if (!hasWebChat) {
    return (
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", padding: "0.75rem", gap: "0.5rem", overflow: "auto" }}>
        <Tile style={{ padding: "0.75rem" }}>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", marginBottom: "0.5rem" }}>
            <Chat size={16} />
            <span style={{ fontWeight: 600, fontSize: "0.875rem" }}>Web chat preview</span>
          </div>
          <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>
            Add a <strong>Chat Input</strong> block with <strong>Channel: Web chat</strong> to enable the preview. Connect it → <strong>AI Agent</strong> → <strong>Chat Output</strong> and Run.
          </p>
        </Tile>
        <InlineNotification
          kind="info"
          title="How it works"
          subtitle="Web chat uses the ChatSession DO (ws /chat/<session> + history 100) proxied via the engine. Other channels (WhatsApp/Telegram) are deferred."
          hideCloseButton
          lowContrast
        />
      </div>
    );
  }

  if (!sessionId) {
    return (
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", gap: "0.5rem", padding: "0.75rem", overflow: "auto" }}>
        {livePageUrl && <LivePageBar livePageUrl={livePageUrl} />}
        <Tile style={{ padding: "0.75rem", width: "100%" }}>
          <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>
            Run the flow to start a preview session. The chat will attach to the new instance automatically.
          </p>
        </Tile>
      </div>
    );
  }

  const reasoningVisible = reasoning.length > 0;
  const canSend = !sending && !drafts.some((d) => d.status === "uploading") && (input.trim().length > 0 || drafts.some((d) => d.status === "done" && !!d.url));

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "var(--cds-layer-01)", overflow: "hidden" }}>
      {livePageUrl && <LivePageBar livePageUrl={livePageUrl} compact />}
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0.5rem 0.75rem",
          borderBottom: "1px solid var(--cds-border-subtle-01)",
          flexShrink: 0,
          background: "var(--cds-layer-01)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 }}>
          <Chat size={16} />
          <span style={{ fontWeight: 600, fontSize: "0.875rem" }}>Web chat</span>
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: 999,
              background: connected ? "var(--cds-support-success)" : "var(--cds-support-warning)",
              display: "inline-block",
            }}
            title={connected ? "Connected" : "Reconnecting… — will send via HTTP"}
          />
          <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {sessionId.slice(0, 8)} {instanceId ? `· ${instanceId.slice(0, 8)}` : ""}
          </span>
        </div>
        <div style={{ display: "flex", gap: "0.25rem" }}>
          <Button kind="ghost" size="sm" hasIconOnly iconDescription="Clear" renderIcon={Renew} onClick={clearChat} tooltipPosition="bottom" />
        </div>
      </div>

      {runError && (
        <div style={{ padding: "0.5rem 0.75rem 0" }}>
          <InlineNotification kind="error" title="Flow error" subtitle={runError} hideCloseButton lowContrast />
        </div>
      )}
      {sendError && (
        <div style={{ padding: "0.5rem 0.75rem 0" }}>
          <InlineNotification
            kind="error"
            title="Send failed"
            subtitle={sendError}
            lowContrast
            onCloseButtonClick={() => setSendError(null)}
          />
        </div>
      )}

      {/* Messages */}
      <div
        ref={listRef}
        style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "1rem 0.75rem", display: "flex", flexDirection: "column", gap: "0.6rem", background: "var(--cds-layer-01)" }}
      >
        {messages.length === 0 && !live && !thinking && !reasoningVisible && tools.length === 0 && !handoff ? (
          <Tile style={{ padding: "0.75rem", background: "var(--cds-layer-02)" }}>
            <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)", margin: 0 }}>No messages yet. Say hello — it will flow through <code>chat_input (web-chat)</code> → agent → <code>chat_output</code>.</p>
          </Tile>
        ) : (
          <>
            {messages.map((m) => (
              <MessageBubble key={m.id} message={m} />
            ))}
            {reasoningVisible && (
              <ReasoningCardView reasoning={reasoning} active={reasoningVisible && !reasoningComplete} />
            )}
            {tools.map((t) => (
              <ToolCardView key={t.id} card={t} />
            ))}
            {handoff && (
              <div
                style={{
                  alignSelf: "flex-start",
                  maxWidth: "92%",
                  minWidth: 0,
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.5rem",
                  padding: "0.6rem 0.75rem",
                  borderRadius: 8,
                  background: "var(--cds-layer-02)",
                  border: "1px solid var(--cds-border-subtle-01)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <InlineLoading status={handoff.decided ? "finished" : "active"} />
                  <span style={{ fontWeight: 600, fontSize: "0.8rem" }}>Human review needed</span>
                </div>
                {handoff.instructions && (
                  <div style={{ fontSize: "0.78rem", color: "var(--cds-text-secondary)", lineHeight: 1.45, wordBreak: "break-word" }}>
                    {handoff.instructions}
                  </div>
                )}
                <div style={{ fontSize: "0.72rem", color: "var(--cds-text-helper)", lineHeight: 1.4 }}>
                  Review this step in the live browser, or decide here.
                </div>
                {!handoff.decided ? (
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <Button size="sm" kind="primary" onClick={() => sendHandoffDecision("approve")}>
                      Approve
                    </Button>
                    <Button size="sm" kind="danger--ghost" onClick={() => sendHandoffDecision("deny")}>
                      Deny
                    </Button>
                  </div>
                ) : (
                  <div style={{ fontSize: "0.75rem", fontWeight: 600, color: handoff.decided === "approve" ? "var(--cds-support-success)" : "var(--cds-text-error)" }}>
                    {handoff.decided === "approve" ? "Approved — resuming…" : "Denied — stopping this step…"}
                  </div>
                )}
              </div>
            )}
            {live && (
              <div
                key="live"
                style={{ alignSelf: "flex-start", maxWidth: "92%", color: "var(--cds-text-primary)", fontSize: "0.875rem", lineHeight: 1.5, wordBreak: "break-word", whiteSpace: "pre-wrap" }}
              >
                <FormattedText text={live.text} />
                {!cancelling && (
                  <span className="flenq-caret" style={{ display: "inline-block", width: "0.5rem", height: "1rem", background: "currentColor", animation: "flenqBlink 0.9s step-end infinite", opacity: 0.7, verticalAlign: "text-bottom", marginLeft: 1 }} />
                )}
              </div>
            )}
            {thinking && (
              <div
                key="thinking"
                style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: "0.6rem", color: "var(--cds-text-secondary)", fontSize: "0.875rem", padding: "0.1rem 0" }}
              >
                <span className="flenq-orbit" style={{ display: "inline-block" }} />
                <span className="flenq-mark">F</span>
                <span>{thinking}</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Composer — rounded chat-pill input + circular carbon-blue send button */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "0.35rem",
          padding: "0.6rem 0.75rem 0",
          borderTop: "1px solid var(--cds-border-subtle-01)",
          background: "var(--cds-layer-01)",
          flexShrink: 0,
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!dragging) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void addFiles(e.dataTransfer.files);
        }}
      >
        {/* Pending attachments — upload state + remove, cleared on send. */}
        {drafts.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", maxHeight: 96, overflowY: "auto" }}>
            {drafts.map((d) => (
              <div
                key={d.id}
                title={d.status === "error" ? d.error : d.name}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.4rem",
                  maxWidth: 220,
                  padding: "0.25rem 0.4rem",
                  borderRadius: 8,
                  border: "1px solid var(--cds-border-subtle-01)",
                  background: "var(--cds-field-01)",
                  fontSize: "0.72rem",
                }}
              >
                {d.preview ? (
                  <img src={d.preview} alt="" style={{ width: 28, height: 28, borderRadius: 5, objectFit: "cover", flexShrink: 0 }} />
                ) : (
                  <Document size={16} style={{ flexShrink: 0 }} color="var(--cds-text-secondary)" />
                )}
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--cds-text-primary)" }}>
                  {d.name}
                </span>
                <span style={{ flexShrink: 0 }}>
                  {d.status === "uploading" && <InlineLoading description="" status="active" />}
                  {d.status === "error" && <ErrorOutline size={14} color="var(--cds-text-error)" />}
                  {d.status === "done" && <Checkmark size={14} color="var(--cds-support-success)" />}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${d.name}`}
                  title="Remove"
                  onClick={() => removeDraft(d.id)}
                  style={{ display: "inline-flex", flexShrink: 0, background: "transparent", border: "none", cursor: "pointer", color: "var(--cds-text-secondary)", padding: 2 }}
                >
                  <Close size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            flexShrink: 0,
          }}
        >
          <div
            style={{
              flex: 1,
              minWidth: 0,
              display: "flex",
              alignItems: "center",
              borderRadius: 999,
              border: `1px solid ${canSend ? "var(--cds-border-interactive)" : dragging ? "var(--cds-border-interactive)" : "var(--cds-border-subtle-01)"}`,
              background: "var(--cds-field-01)",
              padding: "0.15rem 0.35rem 0.15rem 0.15rem",
              transition: "border-color 0.15s ease",
            }}
          >
            <button
              type="button"
              aria-label="Attach a file"
              title="Attach a file (or paste / drop)"
              disabled={sending}
              onClick={() => fileInputRef.current?.click()}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 34,
                height: 34,
                flexShrink: 0,
                borderRadius: "50%",
                border: "none",
                background: "transparent",
                color: "var(--cds-text-secondary)",
                cursor: "pointer",
              }}
            >
              <Attachment size={18} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                void addFiles(e.target.files ?? []);
                e.target.value = "";
              }}
            />
            <input
              id="chat-composer"
              type="text"
              value={input}
              onChange={(e) => setInput((e.target as HTMLInputElement).value)}
              onKeyDown={onKeyDown}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData.files ?? []);
                if (files.length) {
                  e.preventDefault();
                  void addFiles(files);
                }
              }}
              disabled={sending || drafts.some((d) => d.status === "uploading")}
              placeholder={cancelling ? "Stopping…" : connected ? (drafts.some((d) => d.status === "uploading") ? "Uploading…" : running ? "Type to queue — sends when the reply lands" : "Message…") : "Reconnecting… Message will send via HTTP"}
              style={{
                flex: 1,
                border: "none",
                outline: "none",
                background: "transparent",
                color: "var(--cds-text-primary)",
                fontSize: "0.875rem",
                padding: "0.5rem 0",
                boxSizing: "border-box",
                minWidth: 0,
              }}
            />
            {/* Send⇄Stop (spec §8): Send appears when there's something to send
                and no turn is running; a running turn swaps it for Stop. */}
            {running || cancelling ? (
              <span
                style={{
                  display: "inline-flex",
                  width: 34,
                  height: 34,
                  flexShrink: 0,
                  borderRadius: "50%",
                  alignItems: "center",
                  justifyContent: "center",
                  background: cancelling ? "var(--cds-layer-02)" : "#da1e28",
                  color: cancelling ? "var(--cds-text-secondary)" : "var(--cds-text-on-color)",
                  cursor: cancelling ? "default" : "pointer",
                  border: "none",
                  opacity: 1,
                  boxShadow: cancelling ? "none" : "0 1px 4px rgba(0,0,0,0.25)",
                }}
                role="button"
                tabIndex={cancelling ? -1 : 0}
                aria-label={cancelling ? "Stopping…" : "Stop current run"}
                title={cancelling ? "Stopping…" : "Stop current run"}
                onClick={() => {
                  if (!cancelling) stop();
                }}
                onKeyDown={(e) => {
                  if ((e.key === "Enter" || e.key === " ") && !cancelling) {
                    e.preventDefault();
                    stop();
                  }
                }}
              >
                {cancelling ? <InlineLoading size={16} style={{ pointerEvents: "none" }} /> : <Stop size={16} style={{ pointerEvents: "none" }} />}
              </span>
            ) : (
              <span
                style={{
                  display: "inline-flex",
                  width: 34,
                  height: 34,
                  flexShrink: 0,
                  borderRadius: "50%",
                  alignItems: "center",
                  justifyContent: "center",
                  background: canSend ? "#0f62fe" : "var(--cds-layer-02)",
                  color: canSend ? "var(--cds-text-on-color)" : "var(--cds-text-disabled)",
                  cursor: canSend ? "pointer" : "default",
                  border: "none",
                  opacity: canSend ? 1 : 0,
                  transform: canSend ? "scale(1)" : "scale(0.6)",
                  transition: "opacity 0.18s ease, transform 0.18s ease, background 0.15s ease",
                  boxShadow: canSend ? "0 1px 4px rgba(0,0,0,0.25)" : "none",
                }}
                role="button"
                tabIndex={canSend ? 0 : -1}
                aria-label="Send"
                title="Send"
                onClick={() => {
                  if (canSend) void send();
                }}
                onKeyDown={(e) => {
                  if ((e.key === "Enter" || e.key === " ") && canSend) {
                    e.preventDefault();
                    void send();
                  }
                }}
              >
                <Send size={16} style={{ pointerEvents: "none" }} />
              </span>
            )}
          </div>
        </div>
        <div style={{ fontSize: "0.68rem", color: "var(--cds-text-helper)", padding: "0 0 0.5rem" }}>
          {connected ? "Live" : "Reconnecting"} · Session {sessionId.slice(0, 8)} · Enter to send · attach / paste / drop files
          {running ? (cancelling ? " · Stopping…" : " · Stop cancels the current reply") : ""}
          {queuedCount > 0 ? ` · ${queuedCount} queued` : ""}
        </div>
      </div>
    </div>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  const isUser = message.role === "user";
  const hasMedia = !!message.media?.length;
  const [copied, setCopied] = useState(false);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard may be blocked; ignore
    }
  }, [message.text]);

  const share = useCallback(async () => {
    const payload = { title: "Flenq chat", text: message.text };
    try {
      if (navigator.share) {
        await navigator.share(payload);
      } else {
        await navigator.clipboard.writeText(message.text);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }
    } catch {
      // user dismissed or share unsupported
    }
  }, [message.text]);

  return (
    <div
      className="flenq-msg"
      style={{
        alignSelf: isUser ? "flex-end" : "flex-start",
        maxWidth: "92%",
        display: "flex",
        flexDirection: "column",
        alignItems: isUser ? "flex-end" : "flex-start",
      }}
    >
      {/* Media + text render in ONE bubble. Order follows how each side composes:
          assistant replies put produced media AFTER the answer (tools return
          material trailing the explanation); user uploads show the photo first
          then the caption. No hardcoded position — direction-aware only. */}
      {isUser ? (
        <>
          {hasMedia && (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem", width: "100%", marginBottom: "0.25rem" }}>
              {message.media!.map((m, i) => (
                <MediaCard key={`${m.url}-${i}`} media={m} />
              ))}
            </div>
          )}
          {message.text && (
            <div
              style={
                {
                  background: "#0f62fe",
                  color: "var(--cds-text-on-color)",
                  borderRadius: 12,
                  padding: "0.5rem 0.75rem",
                  fontSize: "0.875rem",
                  lineHeight: 1.4,
                  wordBreak: "break-word",
                  whiteSpace: "pre-wrap",
                }
              }
            >
              {message.text}
            </div>
          )}
        </>
      ) : (
        <>
          {message.text && (
            <div
              style={{
                color: "var(--cds-text-primary)",
                fontSize: "0.875rem",
                lineHeight: 1.5,
                wordBreak: "break-word",
                whiteSpace: "pre-wrap",
              }}
            >
              <FormattedText text={message.text} />
            </div>
          )}
          {message.stoppedByUser && (
            <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", fontSize: "0.68rem", color: "var(--cds-text-secondary)", marginTop: "0.25rem" }}>
              <Stop size={11} />
              <span>Stopped by you — this reply is incomplete.</span>
            </div>
          )}
          {hasMedia && (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem", width: "100%", marginTop: "0.35rem" }}>
              {message.media!.map((m, i) => (
                <MediaCard key={`${m.url}-${i}`} media={m} />
              ))}
            </div>
          )}
        </>
      )}
      <div style={{ display: "flex", gap: "0.35rem", alignItems: "center", marginTop: "0.15rem", opacity: 0.6 }}>
        <span style={{ fontSize: "0.68rem" }}>{formatTime(message.at)}</span>
        {message.error && (
          <>
            <Warning size={12} />
            <span style={{ fontSize: "0.68rem" }}>{message.error}</span>
          </>
        )}
      </div>
      {/* Actions: copy / share — revealed on hover so they don't clutter the thread. */}
      <div
        className="flenq-msg-actions"
        style={{
          display: "flex",
          gap: "0.15rem",
          alignItems: "center",
          opacity: 0,
          transition: "opacity 0.15s ease",
          marginTop: "0.1rem",
        }}
      >
        <button
          type="button"
          aria-label={copied ? "Copied" : "Copy"}
          title={copied ? "Copied" : "Copy"}
          onClick={() => void copy()}
          style={actionBtnStyle}
        >
          {copied ? <Checkmark size={14} /> : <Copy size={14} />}
        </button>
        <button type="button" aria-label="Share" title="Share" onClick={() => void share()} style={actionBtnStyle}>
          <Share size={14} />
        </button>
      </div>
    </div>
  );
}

const actionBtnStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 26,
  height: 26,
  borderRadius: 6,
  border: "none",
  background: "transparent",
  color: "var(--cds-text-secondary)",
  cursor: "pointer",
  transition: "background 0.15s ease, color 0.15s ease",
};

function formatSize(bytes?: number): string {
  if (bytes === undefined || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function MediaCard({ media }: { media: ChatMedia }) {
  const src = resolveMediaUrl(media.url);
  const isImage = media.kind === "image" || (media.contentType?.startsWith("image/") ?? /\.(png|jpe?g|gif|webp|svg)$/i.test(src));
  if (isImage) {
    return (
      <a
        href={src}
        target="_blank"
        rel="noreferrer"
        title="Open image"
        style={{ maxWidth: 240, borderRadius: 10, overflow: "hidden", border: "1px solid var(--cds-border-subtle-01)", background: "var(--cds-layer-01)", display: "block", textDecoration: "none" }}
      >
        <img src={src} alt={media.name ?? "attachment"} loading="lazy" style={{ display: "block", width: "100%", maxHeight: 240, objectFit: "cover" }} />
      </a>
    );
  }
  const label = media.name ?? media.key ?? media.url;
  const size = formatSize(media.size);
  return (
    <div style={{ maxWidth: 260, display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.45rem 0.6rem", borderRadius: 8, border: "1px solid var(--cds-border-subtle-01)", background: "var(--cds-layer-01)" }}>
      <Document size={16} style={{ flexShrink: 0 }} color="var(--cds-text-secondary)" />
      <span style={{ flex: 1, minWidth: 0, fontSize: "0.75rem", color: "var(--cds-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={src}>
        {label}
      </span>
      {size && <span style={{ flexShrink: 0, fontSize: "0.68rem", color: "var(--cds-text-secondary)" }}>{size}</span>}
      <a href={src} download={media.name} title="Download" style={{ display: "inline-flex", flexShrink: 0 }}>
        <Download size={14} color="var(--cds-text-secondary)" />
      </a>
    </div>
  );
}
