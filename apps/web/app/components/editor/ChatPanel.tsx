import { useCallback, useEffect, useRef, useState } from "react";
import { Button, InlineLoading, InlineNotification, Tile } from "@carbon/react";
import { Send, Chat, Renew, Warning, Copy, Checkmark, Share } from "@carbon/icons-react";
import { currentUser } from "~/lib/auth";
import { FormattedText } from "./FormattedText";
import { startHeartbeat } from "./heartbeat";

export type ChatMedia = {
  url: string;
  key?: string;
  contentType?: string;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string;
  error?: string;
  media?: ChatMedia[];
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
};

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

// Resolve the bubble role from a history/broadcast entry. History items carry an
// explicit `role`; older broadcasts lack it and fall back to `sender`.
function roleOf(m: { role?: string; sender?: string }): "user" | "assistant" {
  if (m.sender === "User") return "user";
  if (m.role === "user") return "user";
  return "assistant";
}

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 15000;

export function ChatPanel({ sessionId, hasWebChat, instanceId, runError }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [thinking, setThinking] = useState<string | null>(null);
  const [live, setLive] = useState<{ id: string; text: string } | null>(null);
  const [reasoning, setReasoning] = useState("");
  const [tools, setTools] = useState<ToolCard[]>([]);
  const [handoff, setHandoff] = useState<HandoffState | null>(null);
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
            const hist = ((data as { messages?: unknown }).messages ?? []) as Array<{ text?: string; messageId?: string; ts?: number; timestamp?: string; sender?: string; role?: string }>;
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
            if (status === "thinking") setThinking("Flenqing…");
            else if (status === "complete" || status === "truncated") {
              setThinking(null);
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
            if (delta) setReasoning((prev) => prev + delta);
            return;
          }
          // Live streaming answer deltas: append to the in-progress assistant bubble.
          if (t === "stream") {
            const delta = String((data as { delta?: unknown }).delta ?? "");
            const id = String((data as { messageId?: unknown }).messageId ?? "live");
            if (delta) {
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
            setMessages((prev) => {
              if (prev.some((m) => m.role === role && m.text === text)) {
                // Re-broadcast of a bubble we already rendered (e.g. optimistic user) —
                // just make sure any media is attached.
                return prev.map((m) => (m.role === role && m.text === text && media.length ? { ...m, media } : m));
              }
              return [...prev, { id: `m-${Date.now()}-${mid}`, role, text, at: timestamp, media: media.length ? media : undefined }];
            });
            setLive(null);
            setThinking(null);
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

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || !sessionId) return;
    setSending(true);
    setSendError(null);
    setReasoning("");
    setTools([]);
    setHandoff(null);
    const optimistic: ChatMessage = {
      id: `opt-${Date.now()}`,
      role: "user",
      text,
      at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);
    setInput("");

    // eslint-disable-next-line no-console
    console.log("[ChatPanel] send try", { sessionId, text: text.slice(0, 80), wsOpen: wsRef.current?.readyState === WebSocket.OPEN });
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ text }));
        setSending(false);
        return;
      } catch (e) {
        console.error("[ChatPanel] ws send failed, fallback http", e);
      }
    }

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
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ text, sessionId, channel: "web-chat" }),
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
  }, [input, sessionId]);

  const sendHandoffDecision = (action: "approve" | "deny") => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ kind: "handoff", action }));
    setHandoff((prev) => ({ ...(prev ?? {}), decided: action, completing: true }));
  };

  const clearChat = useCallback(() => {
    setMessages([]);
    setLive(null);
    setThinking(null);
    setReasoning("");
    setTools([]);
    setHandoff(null);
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
      <div style={{ flex: 1, minHeight: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: "1rem" }}>
        <Tile style={{ padding: "0.75rem", width: "100%" }}>
          <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>
            Run the flow to start a preview session. The chat will attach to the new instance automatically.
          </p>
        </Tile>
      </div>
    );
  }

  const reasoningVisible = reasoning.length > 0;

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "var(--cds-layer-01)", overflow: "hidden" }}>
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
              <div
                key="reasoning"
                style={{ alignSelf: "flex-start", maxWidth: "92%", fontSize: "0.82rem", color: "var(--cds-text-helper)", lineHeight: 1.4, whiteSpace: "pre-wrap", opacity: 0.85, fontStyle: "italic" }}
              >
                {reasoning}
              </div>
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
                <span className="flenq-caret" style={{ display: "inline-block", width: "0.5rem", height: "1rem", background: "currentColor", animation: "flenqBlink 0.9s step-end infinite", opacity: 0.7, verticalAlign: "text-bottom", marginLeft: 1 }} />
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
          alignItems: "center",
          gap: "0.5rem",
          padding: "0.6rem 0.75rem",
          borderTop: "1px solid var(--cds-border-subtle-01)",
          background: "var(--cds-layer-01)",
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
            border: `1px solid ${input.trim() ? "var(--cds-border-interactive)" : "var(--cds-border-subtle-01)"}`,
            background: "var(--cds-field-01)",
            padding: "0.15rem 0.35rem 0.15rem 0.9rem",
            transition: "border-color 0.15s ease",
          }}
        >
          <input
            id="chat-composer"
            type="text"
            value={input}
            onChange={(e) => setInput((e.target as HTMLInputElement).value)}
            onKeyDown={onKeyDown}
            disabled={sending}
            placeholder={connected ? "Message…" : "Reconnecting… Message will send via HTTP"}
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
          {/* Circular send button — appears once there is text to send */}
          <span
            style={{
              display: "inline-flex",
              width: 34,
              height: 34,
              flexShrink: 0,
              borderRadius: "50%",
              alignItems: "center",
              justifyContent: "center",
              background: input.trim() ? "#0f62fe" : "var(--cds-layer-02)",
              color: input.trim() ? "var(--cds-text-on-color)" : "var(--cds-text-disabled)",
              cursor: input.trim() && !sending ? "pointer" : "default",
              border: "none",
              opacity: input.trim() ? 1 : 0,
              transform: input.trim() ? "scale(1)" : "scale(0.6)",
              transition: "opacity 0.18s ease, transform 0.18s ease, background 0.15s ease",
              boxShadow: input.trim() ? "0 1px 4px rgba(0,0,0,0.25)" : "none",
            }}
            role="button"
            tabIndex={input.trim() ? 0 : -1}
            aria-label="Send"
            title="Send"
            onClick={() => {
              if (input.trim() && !sending) void send();
            }}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && input.trim() && !sending) {
                e.preventDefault();
                void send();
              }
            }}
          >
            <Send size={16} style={{ pointerEvents: "none" }} />
          </span>
        </div>
      </div>
      <div style={{ fontSize: "0.68rem", color: "var(--cds-text-helper)", padding: "0 0.75rem 0.5rem" }}>
        {connected ? "Live" : "Reconnecting"} · Session {sessionId.slice(0, 8)} · Enter to send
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
      {/* Media attachments render as cards (structured results). */}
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
            isUser
              ? {
                  background: "#0f62fe",
                  color: "var(--cds-text-on-color)",
                  borderRadius: 12,
                  padding: "0.5rem 0.75rem",
                  fontSize: "0.875rem",
                  lineHeight: 1.4,
                  wordBreak: "break-word",
                  whiteSpace: "pre-wrap",
                }
              : // Assistant blends into the chat background — no card treatment.
                {
                  color: "var(--cds-text-primary)",
                  fontSize: "0.875rem",
                  lineHeight: 1.5,
                  wordBreak: "break-word",
                  whiteSpace: "pre-wrap",
                }
          }
        >
          {isUser ? message.text : <FormattedText text={message.text} />}
        </div>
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

function MediaCard({ media }: { media: ChatMedia }) {
  const isImage = media.contentType?.startsWith("image/") ?? /\.(png|jpe?g|gif|webp|svg)$/i.test(media.url);
  if (isImage) {
    return (
      <div style={{ maxWidth: 240, borderRadius: 10, overflow: "hidden", border: "1px solid var(--cds-border-subtle-01)", background: "var(--cds-layer-01)" }}>
        <img src={media.url} alt="attachment" style={{ display: "block", width: "100%", maxHeight: 240, objectFit: "cover" }} />
      </div>
    );
  }
  return (
    <div style={{ maxWidth: 240, display: "flex", alignItems: "center", gap: "0.4rem", padding: "0.4rem 0.6rem", borderRadius: 8, border: "1px solid var(--cds-border-subtle-01)", background: "var(--cds-layer-01)" }}>
      <span style={{ fontSize: "0.75rem", color: "var(--cds-text-primary)", wordBreak: "break-all" }}>
        {media.key ?? media.url}
      </span>
    </div>
  );
}
