export type LiveView = { url: string; targetId?: string; mode?: string };

/**
 * LiveBrowser — the embeddable Live View pane for the public chat page. When
 * the agent mints a browser Live View (`{ type: "browser", url, … }` over the
 * session socket), the page slides this in on the left and nudges the chat to
 * a right-hand panel. Everything uses the chat theme vars; no Carbon.
 */
export function LiveBrowser({ live, onClose }: { live: LiveView; onClose: () => void }) {
  return (
    <div
      style={{
        height: "100%",
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
        background: "#fff",
        borderRight: "1px solid var(--chat-border)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          flexShrink: 0,
          padding: "0.5rem 0.75rem",
          borderBottom: "1px solid var(--chat-border)",
          background: "var(--chat-surface)",
        }}
      >
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.35rem",
            padding: "0.1rem 0.5rem",
            borderRadius: 999,
            border: "1px solid var(--chat-border)",
            fontSize: "0.64rem",
            fontWeight: 700,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            color: "var(--chat-muted)",
          }}
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: 999,
              background: "var(--chat-primary)",
              display: "inline-block",
            }}
          />
          Live
        </span>
        <span style={{ fontWeight: 600, fontSize: "0.8rem", color: "var(--chat-text)" }}>Browser — Live View</span>
        {live.mode && <span style={{ fontSize: "0.7rem", color: "var(--chat-muted)" }}>{live.mode}</span>}
        {live.targetId && (
          <span style={{ fontSize: "0.7rem", color: "var(--chat-muted)" }} title={live.targetId}>
            {live.targetId.slice(0, 8)}
          </span>
        )}
        <div style={{ flex: 1 }} />
        <a
          href={live.url}
          target="_blank"
          rel="noopener noreferrer"
          style={{ fontSize: "0.75rem", color: "var(--chat-primary)", textDecoration: "none", flexShrink: 0 }}
        >
          Open in new tab
        </a>
        <button
          type="button"
          aria-label="Close live view"
          title="Close live view"
          onClick={onClose}
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 28,
            height: 28,
            borderRadius: 8,
            border: "none",
            background: "transparent",
            color: "var(--chat-muted)",
            cursor: "pointer",
            fontSize: "0.9rem",
            lineHeight: 1,
            flexShrink: 0,
          }}
        >
          ×
        </button>
      </div>
      <iframe
        key={live.targetId ?? live.url}
        src={live.url}
        title="Live browser view"
        sandbox="allow-same-origin allow-scripts allow-forms"
        style={{ flex: 1, minHeight: 0, width: "100%", border: "none", background: "#fff" }}
      />
    </div>
  );
}