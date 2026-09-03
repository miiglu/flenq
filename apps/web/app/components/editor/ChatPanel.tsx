import { useCallback, useEffect, useRef, useState } from "react";
import { Button, InlineNotification, TextInput, Tile } from "@carbon/react";
import { Send, Chat, Renew, Warning } from "@carbon/icons-react";
import { currentUser } from "~/lib/auth";

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string;
  error?: string;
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

// Resolve the bubble role from a history/broadcast entry. History items carry an
// explicit `role`; older broadcasts lack it and fall back to `sender`.
function roleOf(m: { role?: string; sender?: string }): "user" | "assistant" {
  if (m.sender === "User") return "user";
  if (m.role === "user") return "user";
  return "assistant";
}

export function ChatPanel({ sessionId, hasWebChat, instanceId, runError }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [thinking, setThinking] = useState<string | null>(null);
  const [live, setLive] = useState<{ id: string; text: string } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const scrollToBottom = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, live, thinking, scrollToBottom]);

  // Connect WS for live history + push. Connects directly to the engine worker's /chat/:session
  // (single hop to the ChatSession DO), since the API-proxied upgrade gets canceled.
  useEffect(() => {
    if (!sessionId || !hasWebChat) {
      setConnected(false);
      return;
    }
    let closed = false;
    const url = chatWsUrl(sessionId);

    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(url);
      wsRef.current = ws;
    } catch {
      setConnected(false);
      return;
    }

    ws.onopen = () => {
      if (closed) return;
      // eslint-disable-next-line no-console
      console.log("[ChatPanel] ws open", { sessionId, url });
      setConnected(true);
      setSendError(null);
    };
    ws.onerror = (ev) => {
      // eslint-disable-next-line no-console
      console.error("[ChatPanel] ws error", { sessionId, url, ev });
      setConnected(false);
    };
    ws.onclose = (ev) => {
      // eslint-disable-next-line no-console
      console.log("[ChatPanel] ws close", { sessionId, code: ev.code, reason: ev.reason });
      if (!closed) setConnected(false);
    };
    ws.onmessage = (ev) => {
      // eslint-disable-next-line no-console
      console.log("[ChatPanel] ws message", String(ev.data).slice(0, 500));
      try {
        const raw = String(ev.data);
        const data = JSON.parse(raw) as Record<string, unknown>;
        const t = (data as { type?: string }).type;
        if (t === "history") {
          const hist = ((data as { messages?: unknown }).messages ?? []) as Array<{ text?: string; messageId?: string; ts?: number; timestamp?: string; sender?: string; role?: string }>;
          if (hist.length) {
            setMessages((prev) => {
              // keep optimistic user bubbles, merge history messages (keeps role)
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
        // Progressive status events: flenqing (reasoning) / running a tool / complete.
        if (t === "status") {
          const status = String((data as { status?: unknown }).status ?? "");
          if (status === "thinking") setThinking("Flenqing…");
          else if (status === "tool") {
            const name = String((data as { name?: unknown }).name ?? "tool");
            setThinking(`Flenqing${name && name !== "tool" ? ` with ${name}` : ""}…`);
          } else if (status === "complete") {
            setThinking(null);
          }
          return;
        }
        // Live streaming deltas: append to the in-progress assistant bubble.
        if (t === "stream") {
          const delta = String((data as { delta?: unknown }).delta ?? "");
          const id = String((data as { messageId?: unknown }).messageId ?? "live");
          if (delta) {
            setLive((prev) => ({ id: prev?.id ?? id, text: (prev?.text ?? "") + delta }));
          }
          return;
        }
        // DO broadcasts { type:"message", messageId, text, role, ts } for both
        // assistant replies and user messages (persisted + re-broadcast on ingest).
        const text = (data as { text?: unknown }).text;
        if (typeof text === "string" && text) {
          const role = roleOf(data as { role?: string; sender?: string });
          const ts = (data as { ts?: number; timestamp?: string }).ts;
          const timestamp = (data as { timestamp?: string }).timestamp ?? (ts ? new Date(ts).toISOString() : new Date().toISOString());
          const mid = String((data as { messageId?: string }).messageId ?? "");
          setMessages((prev) => {
            // If this is a re-broadcast of the message we optimistically rendered
            // (same role+text), leave the optimistic bubble as-is.
            if (prev.some((m) => m.role === role && m.text === text)) return prev;
            return [...prev, { id: `m-${Date.now()}-${mid}`, role, text, at: timestamp }];
          });
          setLive(null);
          setThinking(null);
        }
      } catch {
        // ignore malformed
      }
    };


    return () => {
      closed = true;
      wsRef.current = null;
      try {
        ws?.close();
      } catch {}
    };
  }, [sessionId, hasWebChat]);

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || !sessionId) return;
    setSending(true);
    setSendError(null);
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
    // Prefer WS if open
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ text }));
        // eslint-disable-next-line no-console
        console.log("[ChatPanel] send via ws", { sessionId });
        setSending(false);
        return;
      } catch (e) {
        // eslint-disable-next-line no-console
        console.error("[ChatPanel] ws send failed, fallback http", e);
      }
    }

    // Fallback HTTP POST /chat/<session> → API proxies to engine DO → INBOUND_QUEUE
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
      // mark optimistic as error
      setMessages((prev) => prev.map((m) => (m.id === optimistic.id ? { ...m, error: msg } : m)));
    } finally {
      setSending(false);
    }
  }, [input, sessionId]);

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
            title={connected ? "Connected" : "Offline — will send via HTTP"}
          />
          <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {sessionId.slice(0, 8)} {instanceId ? `· ${instanceId.slice(0, 8)}` : ""}
          </span>
        </div>
        <div style={{ display: "flex", gap: "0.25rem" }}>
          <Button kind="ghost" size="sm" hasIconOnly iconDescription="Clear" renderIcon={Renew} onClick={() => setMessages([])} tooltipPosition="bottom" />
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
        style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0.75rem", display: "flex", flexDirection: "column", gap: "0.5rem", background: "var(--cds-layer-01)" }}
      >
        {messages.length === 0 && !live && !thinking ? (
          <Tile style={{ padding: "0.75rem", background: "var(--cds-layer-02)" }}>
            <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)", margin: 0 }}>No messages yet. Say hello — it will flow through <code>chat_input (web-chat)</code> → agent → <code>chat_output</code>.</p>
          </Tile>
        ) : (
          <>
            {messages.map((m) => (
              <div
                key={m.id}
                style={{
                  alignSelf: m.role === "user" ? "flex-end" : "flex-start",
                  maxWidth: "82%",
                  background: m.role === "user" ? "var(--cds-interactive)" : "var(--cds-layer-02)",
                  color: m.role === "user" ? "var(--cds-text-on-color)" : "var(--cds-text-primary)",
                  border: `1px solid ${m.role === "user" ? "transparent" : "var(--cds-border-subtle-01)"}`,
                  borderRadius: 12,
                  padding: "0.5rem 0.75rem",
                  fontSize: "0.875rem",
                  lineHeight: 1.4,
                  wordBreak: "break-word",
                  whiteSpace: "pre-wrap",
                }}
              >
                <div>{m.text}</div>
                <div style={{ display: "flex", gap: "0.35rem", alignItems: "center", marginTop: "0.25rem", opacity: 0.75 }}>
                  <span style={{ fontSize: "0.68rem" }}>{formatTime(m.at)}</span>
                  {m.error && (
                    <>
                      <Warning size={12} />
                      <span style={{ fontSize: "0.68rem" }}>{m.error}</span>
                    </>
                  )}
                </div>
              </div>
            ))}
            {live && (
              <div
                key="live"
                style={{ alignSelf: "flex-start", maxWidth: "82%", background: "var(--cds-layer-02)", color: "var(--cds-text-primary)", border: "1px solid var(--cds-border-subtle-01)", borderRadius: 12, padding: "0.5rem 0.75rem", fontSize: "0.875rem", lineHeight: 1.4, wordBreak: "break-word", whiteSpace: "pre-wrap" }}
              >
                <div>{live.text}</div>
                <span className="flenq-caret" style={{ display: "inline-block", width: "0.5rem", height: "1rem", background: "currentColor", animation: "flenqBlink 0.9s step-end infinite", opacity: 0.7 }} />
              </div>
            )}
            {thinking && (
              <div
                key="thinking"
                style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: "0.5rem", maxWidth: "82%", background: "var(--cds-layer-02)", color: "var(--cds-text-secondary)", border: "1px solid var(--cds-border-subtle-01)", borderRadius: 12, padding: "0.5rem 0.75rem", fontSize: "0.875rem" }}
              >
                <span className="flenq-dots" style={{ display: "inline-flex", gap: "0.2rem", alignItems: "center", height: "1rem" }}>
                  <span style={{ width: 6, height: 6, borderRadius: "50%", background: "currentColor", display: "inline-block", animation: "flenqWave 1s ease-in-out infinite" }} />
                  <span style={{ width: 6, height: 6, borderRadius: "50%", background: "currentColor", display: "inline-block", animation: "flenqWave 1s ease-in-out 0.2s infinite" }} />
                  <span style={{ width: 6, height: 6, borderRadius: "50%", background: "currentColor", display: "inline-block", animation: "flenqWave 1s ease-in-out 0.4s infinite" }} />
                </span>
                <span>{thinking}</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Composer */}
      <div
        style={{
          display: "flex",
          gap: "0.5rem",
          padding: "0.5rem 0.75rem",
          borderTop: "1px solid var(--cds-border-subtle-01)",
          background: "var(--cds-layer-01)",
          alignItems: "flex-end",
          flexShrink: 0,
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <TextInput
            id="chat-composer"
            labelText=""
            hideLabel
            placeholder={connected ? "Message…" : "Message (HTTP)…"}
            value={input}
            onChange={(e) => setInput((e.target as HTMLInputElement).value)}
            onKeyDown={onKeyDown}
            disabled={sending}
            size="sm"
          />
        </div>
        <Button
          kind="primary"
          size="sm"
          renderIcon={Send}
          iconDescription="Send"
          hasIconOnly={!input.trim()}
          onClick={() => void send()}
          disabled={!input.trim() || sending}
          tooltipPosition="top"
        >
          {input.trim() ? "Send" : ""}
        </Button>
      </div>
      <div style={{ fontSize: "0.68rem", color: "var(--cds-text-helper)", padding: "0 0.75rem 0.5rem" }}>
        {connected ? "Live" : "Offline"} · Session {sessionId.slice(0, 8)} · Enter to send
      </div>
    </div>
  );
}
