import { IconPlus, IconX } from "./icons";
import { Avatar, type ChatBrand } from "./primitives";

export type SidebarItem = {
  id: string;
  title: string | null;
  updatedAt: string;
};

/**
 * Conversation sidebar (Claude-style). A collapsible left drawer — hidden by
 * default, toggled from the header; overlays on mobile with a backdrop. Lists the
 * visitor's threads (AI titles, "New chat" until generated) and lets them open a
 * new conversation or resume any past one.
 */
export function Sidebar(props: {
  open: boolean;
  onClose: () => void;
  conversations: SidebarItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  creatingNew: boolean;
  brand?: ChatBrand;
}) {
  const { open, onClose, conversations, activeId, onSelect, onNewChat, creatingNew, brand } = props;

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
    <>
      {open && <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 39, background: "rgba(0,0,0,0.25)", backdropFilter: "blur(1px)" }} aria-hidden />}
      <aside
        aria-hidden={!open}
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          bottom: 0,
          width: 300,
          maxWidth: "85vw",
          zIndex: 40,
          background: "var(--chat-surface)",
          borderRight: "1px solid var(--chat-border)",
          display: "flex",
          flexDirection: "column",
          transform: open ? "translateX(0)" : "translateX(-100%)",
          transition: "transform 0.2s ease",
          visibility: open ? "visible" : "hidden",
          colorScheme: "light",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", padding: "0.9rem 1rem", borderBottom: "1px solid var(--chat-border)" }}>
          <Avatar brand={brand} size={30} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: "0.9rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{brand?.name ?? "Chat"}</div>
          </div>
          <button type="button" aria-label="Close menu" title="Close" onClick={onClose} style={iconBtnStyle}>
            <IconX size={16} />
          </button>
        </div>

        <div style={{ padding: "0.75rem 1rem" }}>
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

        <div style={{ padding: "0.6rem 1rem", borderTop: "1px solid var(--chat-border)", fontSize: "0.68rem", color: "var(--chat-muted)" }}>
          Powered by <span style={{ fontWeight: 600 }}>Flenq</span>
        </div>
      </aside>
    </>
  );
}

const iconBtnStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 28,
  height: 28,
  borderRadius: 6,
  border: "none",
  background: "transparent",
  color: "var(--chat-muted)",
  cursor: "pointer",
  flexShrink: 0,
};