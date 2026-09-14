import { IconMenu, IconPlus, IconX } from "./icons";
import type { ChatBrand } from "./primitives";

export type SidebarItem = {
  id: string;
  title: string | null;
  updatedAt: string;
};

/**
 * Conversation side nav (Carbon SideNav-style app shell). A full-height column
 * that sits beside the content area — NOT a header menu and NOT a detached rail.
 * Its own top toolbar (height-matched to the header: 56px) carries the collapse
 * toggle, so open/close never looks like a separate element. Expanded: 288px
 * with brand, "New chat", the thread list and a footer; collapsed: a slim 46px
 * column, still aligned with the header line. Theming is `--chat-*` vars only.
 */
export function Sidebar(props: {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  conversations: SidebarItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  creatingNew: boolean;
  brand?: ChatBrand;
}) {
  const { open, onOpen, onClose, conversations, activeId, onSelect, onNewChat, creatingNew, brand } = props;

  const time = (iso: string): string => {
    try {
      const d = new Date(iso);
      const diff = Date.now() - d.getTime();
      if (diff < 60_000) return "now";
      if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
      if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
      return d.toLocaleDateString([], { month: "short", day: "numeric" });
    } catch {
      return "";
    }
  };

  return (
    <nav
      aria-label="Conversations"
      style={{
        width: open ? 288 : 46,
        flexShrink: 0,
        height: "100dvh",
        position: "sticky",
        top: 0,
        display: "flex",
        flexDirection: "column",
        background: "var(--chat-surface)",
        borderRight: "1px solid var(--chat-border)",
        transition: "width 0.22s ease",
      }}
    >
      {/* Top toolbar — aligned with the content header so the toggle is part of the chrome */}
      <div style={{ height: 56, flexShrink: 0, display: "flex", alignItems: "center", gap: "0.55rem", padding: "0 0.6rem", borderBottom: "1px solid var(--chat-border)" }}>
        <button
          type="button"
          aria-label={open ? "Collapse conversations" : "Open conversations"}
          title={open ? "Collapse" : "Conversations"}
          onClick={open ? onClose : onOpen}
          style={toggleBtnStyle}
        >
          {open ? <IconX size={18} /> : <IconMenu size={18} />}
        </button>
        {open && (
          <div style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: "0.9rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {brand?.name ?? "Chat"}
          </div>
        )}
      </div>

      {/* Collapsed: "New chat" stays reachable as an icon under the rail toggle */}
      {!open && (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.4rem", paddingTop: "0.4rem" }}>
          <button
            type="button"
            aria-label="New chat"
            title="New chat"
            onClick={onNewChat}
            disabled={creatingNew}
            style={{ ...toggleBtnStyle, color: "var(--chat-primary)" }}
          >
            {creatingNew ? <span className="chat-spinner" style={{ width: 14, height: 14 }} /> : <IconPlus size={18} />}
          </button>
        </div>
      )}

      {open && (
        <>
          <div style={{ padding: "0.75rem 0.9rem" }}>
            <button
              type="button"
              onClick={onNewChat}
              disabled={creatingNew}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "0.5rem",
                padding: "0.5rem 0.75rem",
                borderRadius: 8,
                border: "1px solid var(--chat-primary)",
                background: "var(--chat-primary)",
                color: "var(--chat-primary-contrast)",
                fontSize: "0.8rem",
                fontWeight: 600,
                cursor: creatingNew ? "default" : "pointer",
                opacity: creatingNew ? 0.7 : 1,
              }}
            >
              {creatingNew && <span className="chat-spinner" style={{ width: 12, height: 12, borderTopColor: "var(--chat-primary-contrast)" }} />}
              <IconPlus size={14} />
              New chat
            </button>
          </div>

          <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0 0.5rem 0.5rem", display: "flex", flexDirection: "column", gap: "0.15rem" }}>
            <div style={{ fontSize: "0.68rem", color: "var(--chat-muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em", padding: "0.4rem 0.6rem" }}>Conversations</div>
            {conversations.length === 0 && (
              <div style={{ fontSize: "0.78rem", color: "var(--chat-muted)", padding: "0.5rem 0.6rem", lineHeight: 1.45 }}>No conversations yet. Start one with “New chat”.</div>
            )}
            {conversations.map((c) => {
              const active = c.id === activeId;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelect(c.id)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    width: "100%",
                    textAlign: "left",
                    padding: "0.45rem 0.6rem",
                    borderRadius: 8,
                    border: "none",
                    background: active ? "var(--chat-primary-soft)" : "transparent",
                    color: active ? "var(--chat-primary)" : "var(--chat-text)",
                    fontSize: "0.8rem",
                    cursor: "pointer",
                    transition: "background 0.12s ease",
                  }}
                >
                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: active ? 600 : 400 }}>
                    {c.title?.trim() ? c.title : "New chat"}
                  </span>
                  <span style={{ flexShrink: 0, fontSize: "0.66rem", color: "var(--chat-muted)" }}>{time(c.updatedAt)}</span>
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", padding: "0.4rem 0.6rem", borderTop: "1px solid var(--chat-border)" }}>
            <div style={{ flex: 1, fontSize: "0.68rem", color: "var(--chat-muted)" }}>
              Powered by <span style={{ fontWeight: 600 }}>Flenq</span>
            </div>
          </div>
        </>
      )}
    </nav>
  );
}

const toggleBtnStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 32,
  height: 32,
  flexShrink: 0,
  borderRadius: 8,
  border: "none",
  background: "transparent",
  color: "var(--chat-muted)",
  cursor: "pointer",
  transition: "background 0.15s ease, color 0.15s ease",
};