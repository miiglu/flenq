import { useEffect, useRef, useState } from "react";
import { Button, InlineLoading, Tag } from "@carbon/react";
import { Close, Minimize, Maximize, Launch } from "@carbon/icons-react";
import { startHeartbeat } from "./heartbeat";

/**
 * Live browser overlay — the "desktop-wide layer" for Workstream B.
 *
 * Floats over the canvas (independent of the inspector tabs) and mirrors the
 * Cloudflare Browser Run Live View into the editor during a run:
 *   - watches the ChatSession socket for `browser` / `handoff` / `status` /
 *     `tool` / `reasoning` events (its own lightweight socket, never touches the
 *     chat panel);
 *   - left: live iframe of the CDP frontend (re-make keyed by targetId), with
 *     an "Open in new tab" fallback for hosts that block embedding;
 *   - right: live transcript of the AI/browser interaction;
 *   - handoff banner (Carbon InlineLoading while pending, Tag on completion);
 *   - collapsible: minimize to a small pill, close entirely (a new mint reopens).
 *
 * Spec: docs/browser-live-view-and-stream-v1.md / spec §3.13. Requires the
 * Browser Run add-on + remote-mode execution to actually mint URLs.
 */
const env = import.meta.env as Record<string, string | undefined>;
const API_URL = env["VITE_API_URL"] ?? "";
const ENGINE_URL = env["VITE_ENGINE_URL"] ?? "";

function toWsBase(base: string): string {
  try {
    const u = new URL(base);
    const proto = u.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${u.host}`;
  } catch {
    return "";
  }
}

function chatWsUrl(sessionId: string): string {
  const engine = ENGINE_URL.replace(/\/$/, "");
  if (engine) {
    const u = toWsBase(engine);
    if (u) return `${u}/chat/${encodeURIComponent(sessionId)}?session=${encodeURIComponent(sessionId)}`;
  }
  const api = API_URL.replace(/\/$/, "");
  if (api) {
    const u = toWsBase(api);
    if (u) return `${u}/chat/${encodeURIComponent(sessionId)}?session=${encodeURIComponent(sessionId)}`;
  }
  const proto = typeof window !== "undefined" && window.location.protocol === "https:" ? "wss:" : "ws:";
  const host = typeof window !== "undefined" ? window.location.host : "localhost:8789";
  return `${proto}//${host}/chat/${encodeURIComponent(sessionId)}?session=${encodeURIComponent(sessionId)}`;
}

type FeedItem = {
  id: number;
  kind: "ai" | "tool" | "browser" | "handoff";
  text: string;
  at: number;
};

const KIND_DOT: Record<FeedItem["kind"], string> = {
  ai: "var(--cds-link-primary)",
  tool: "var(--cds-text-placeholder)",
  browser: "var(--cds-support-success)",
  handoff: "var(--cds-support-caution)",
};

const FEED_MAX = 150;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 15000;

export function LiveViewOverlay({ sessionId, visible }: { sessionId: string | null; visible: boolean }) {
  const [card, setCard] = useState<{ url: string; targetId?: string; mode?: string } | null>(null);
  const [pending, setPending] = useState<{ instructions?: string } | null>(null);
  const [handoffDone, setHandoffDone] = useState<{ success: boolean; reason?: string } | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [aiBuf, setAiBuf] = useState("");
  const [minimized, setMinimized] = useState(false);
  const [connected, setConnected] = useState(false);
  const feedId = useRef(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttempt = useRef(0);
  const reconnectTimer = useRef<number | null>(null);
  const heartbeatStop = useRef<(() => void) | null>(null);
  const aiBufRef = useRef("");

  const push = (kind: FeedItem["kind"], text: string) => {
    feedId.current += 1;
    const item = { id: feedId.current, kind, text, at: Date.now() };
    setFeed((prev) => {
      if (kind === "ai" && prev.length && prev[prev.length - 1].kind === "ai") {
        const tail = [...prev];
        tail[tail.length - 1] = { ...tail[tail.length - 1], text: text || tail[tail.length - 1].text };
        return tail;
      }
      return [...prev.slice(-(FEED_MAX - 1)), ...(text ? [item] : [])];
    });
  };

  const flushAi = () => {
    const buf = aiBufRef.current;
    if (buf.trim()) push("ai", buf.trim());
    aiBufRef.current = "";
    setAiBuf("");
  };

  // New live events always surface again even after the user closed the overlay.
  const reopen = () => {
    setMinimized(false);
  };
  const dismissed = useRef(false);

  useEffect(() => {
    if (!sessionId || !visible) {
      setConnected(false);
      return;
    }
    dismissed.current = false;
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
        const attempt = reconnectAttempt.current;
        const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempt, RECONNECT_MAX_MS);
        reconnectAttempt.current = attempt + 1;
        if (reconnectTimer.current) window.clearTimeout(reconnectTimer.current);
        reconnectTimer.current = window.setTimeout(() => {
          if (!closed) open();
        }, delay);
      };
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(String(ev.data)) as Record<string, unknown>;
          const t = (data as { type?: string }).type;
          if (t === "browser") {
            const url2 = String((data as { url?: unknown }).url ?? "");
            if (url2) {
              const wasDismissed = dismissed.current;
              dismissed.current = false;
              setCard((prev) => (prev && prev.url === url2 ? prev : { url: url2, targetId: (data as { targetId?: string }).targetId, mode: (data as { mode?: string }).mode }));
              flushAi();
              push("browser", `Live view ready${wasDismissed ? " (reopened)" : ""}`);
              if (wasDismissed) setMinimized(false);
            }
            return;
          }
          if (t === "handoff") {
            const status = String((data as { status?: unknown }).status ?? "");
            flushAi();
            if (status === "started") {
              setPending((prev) => ({ ...(prev ?? {}), instructions: String((data as { instructions?: unknown }).instructions ?? "") }));
              setHandoffDone(null);
              push("handoff", "Waiting for the human in the live browser…");
            } else if (status === "complete") {
              const success = Boolean((data as { success?: unknown }).success);
              const reason = String((data as { reason?: unknown }).reason ?? "");
              setPending(null);
              setHandoffDone({ success, reason: reason || undefined });
              push("handoff", `Human review ${success ? "done" : reason ? `failed — ${reason}` : "failed"}`);
            }
            return;
          }
          if (t === "tool") {
            // Only the browser tool's own activity belongs in the live-browser
            // console. Every other tool's card already renders in ChatPanel;
            // mirroring them here would mislabel them as browser actions.
            const name = String((data as { name?: unknown }).name ?? "tool");
            if (name !== "browser") return;
            const status = String((data as { status?: unknown }).status ?? "running");
            const args = (data as { args?: Record<string, unknown> }).args ?? {};
            const action = String(typeof args.action === "string" ? args.action : "");
            flushAi();
            push("tool", status === "running" ? `browser: ${action || "working…"}` : `browser: ${action || "browser"} — ${status}`);
            return;
          }
          if (t === "status") {
            const status = String((data as { status?: unknown }).status ?? "");
            if (status === "complete" || status === "thinking" || status === "truncated") {
              flushAi();
            }
            return;
          }
          if (t === "reasoning") {
            const delta = String((data as { delta?: unknown }).delta ?? "");
            if (delta) {
              aiBufRef.current = (aiBufRef.current || "") + delta;
              setAiBuf((prev) => prev + delta);
            }
            return;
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
  }, [sessionId, visible]);

  if (!sessionId || !visible) return null;
  const showCard = card !== null;
  const hasActivity = showCard || pending !== null || handoffDone !== null || feed.length > 0;
  if (!hasActivity) return null;

  // Minimized pill — Carbon live indicator, zero custom animation.
  if (minimized) {
    return (
      <div
        style={{
          position: "fixed",
          right: 24,
          bottom: 24,
          zIndex: 20,
        }}
      >
        <Button kind="tertiary" size="sm" onClick={() => setMinimized(false)} title="Expand live browser view">
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
            <InlineLoading status="active" />
            <span>Live browser view</span>
          </span>
        </Button>
      </div>
    );
  }

  return (
    <div
      style={{
        position: "fixed",
        left: "50%",
        top: "50%",
        transform: "translate(calc(-50% - 184px), -50%)",
        width: "min(920px, calc(100vw - 480px))",
        height: "min(84vh, calc(100vh - 96px))",
        background: "var(--cds-layer-01)",
        border: "1px solid var(--cds-border-subtle-01)",
        borderRadius: 12,
        boxShadow: "0 18px 48px rgba(0,0,0,0.28)",
        overflow: "hidden",
        zIndex: 20,
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          padding: "0.5rem 0.75rem",
          borderBottom: "1px solid var(--cds-border-subtle-01)",
          background: "var(--cds-layer-02)",
          flexShrink: 0,
        }}
      >
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.35rem",
            padding: "0.1rem 0.5rem",
            borderRadius: 999,
            border: "1px solid var(--cds-border-subtle-01)",
            background: "var(--cds-layer-01)",
            fontSize: "0.65rem",
            fontWeight: 700,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            color: "var(--cds-text-secondary)",
          }}
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: 999,
              background: connected && showCard ? "var(--cds-support-success)" : "var(--cds-text-placeholder)",
            }}
          />
          Live
        </span>
        <span style={{ fontWeight: 600, fontSize: "0.875rem" }}>Browser — Live View</span>
        {card?.mode && <Tag type="gray">{card.mode}</Tag>}
        {card?.targetId && (
          <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={card.targetId}>
            {card.targetId.slice(0, 8)}
          </span>
        )}
        <div style={{ flex: 1 }} />
        {card?.url && (
          <a
            href={card.url}
            target="_blank"
            rel="noopener noreferrer"
            style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem", fontSize: "0.75rem", color: "var(--cds-link-primary)", textDecoration: "none" }}
          >
            <Launch size={14} />
            Open in new tab
          </a>
        )}
        <Button kind="ghost" size="sm" hasIconOnly iconDescription="Minimize" renderIcon={Minimize} onClick={() => setMinimized(true)} tooltipPosition="bottom" />
        <Button
          kind="ghost"
          size="sm"
          hasIconOnly
          iconDescription="Close"
          renderIcon={Close}
          onClick={() => {
            dismissed.current = true;
            setMinimized(false);
            setCard(null);
            setPending(null);
            setHandoffDone(null);
            setFeed([]);
          }}
          tooltipPosition="bottom"
        />
      </div>

      {/* Handoff strip */}
      {pending && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            padding: "0.5rem 0.75rem",
            borderBottom: "1px solid var(--cds-border-subtle-01)",
            background: "var(--cds-layer-02)",
            flexShrink: 0,
          }}
        >
          <InlineLoading status="active" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: "0.8rem", fontWeight: 600 }}>Waiting on your review</div>
            {pending.instructions && (
              <div style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)", wordBreak: "break-word" }}>{pending.instructions}</div>
            )}
          </div>
          <Tag type="blue">Approve or deny in the live browser</Tag>
        </div>
      )}
      {handoffDone && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            padding: "0.5rem 0.75rem",
            borderBottom: "1px solid var(--cds-border-subtle-01)",
            background: "var(--cds-layer-02)",
            flexShrink: 0,
          }}
        >
          <Tag type={handoffDone.success ? "green" : "red"}>
            {handoffDone.success ? "Human review done" : handoffDone.reason ? `Human review failed — ${handoffDone.reason}` : "Human review failed"}
          </Tag>
        </div>
      )}

      {/* Body: full-width live browser + compact activity console below */}
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div style={{ flex: 1, minHeight: 0, background: "#fff", position: "relative" }}>
          {showCard ? (
            <iframe
              key={card.targetId ?? card.url}
              src={card.url}
              title="Live browser view"
              sandbox="allow-same-origin allow-scripts allow-forms"
              style={{ width: "100%", height: "100%", border: "none", display: "block" }}
            />
          ) : (
            <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <InlineLoading status="active" description="Waiting for the browser…" />
            </div>
          )}
        </div>

        {/* AI activity console — slim, muted, professional */}
        {(hasActivity && feed.length > 0) || aiBuf ? (
          <div style={{ height: 148, flexShrink: 0, borderTop: "1px solid var(--cds-border-subtle-01)", background: "var(--cds-layer-02)", display: "flex", flexDirection: "column", minHeight: 0 }}>
            <div style={{ padding: "0.4rem 0.75rem", fontWeight: 600, fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--cds-text-secondary)", borderBottom: "1px solid var(--cds-border-subtle-01)", flexShrink: 0 }}>
              AI activity
            </div>
            <div style={{ flex: 1, overflowY: "auto", padding: "0.4rem 0.75rem", display: "flex", flexDirection: "column", gap: "0.35rem" }}>
              {aiBuf && (
                <div style={{ display: "flex", gap: "0.4rem", alignItems: "flex-start", fontSize: "0.72rem", color: "var(--cds-text-helper)", lineHeight: 1.45, whiteSpace: "pre-wrap", opacity: 0.9 }}>
                  <span style={{ width: 6, height: 6, borderRadius: 999, background: KIND_DOT.ai, flexShrink: 0, marginTop: "0.32rem" }} />
                  <span>{aiBuf}</span>
                </div>
              )}
              {feed.map((item) => (
                <div key={item.id} style={{ display: "flex", gap: "0.4rem", alignItems: "flex-start", fontSize: "0.72rem" }}>
                  <span style={{ width: 6, height: 6, borderRadius: 999, background: KIND_DOT[item.kind], flexShrink: 0, marginTop: "0.32rem" }} />
                  <span style={{ color: "var(--cds-text-primary)", wordBreak: "break-word", lineHeight: 1.45 }}>{item.text}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}