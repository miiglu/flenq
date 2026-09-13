import { useCallback, useState } from "react";
import { FormattedText } from "~/components/editor/FormattedText";
import type { ChatMessage } from "~/lib/chatRuntime";
import { IconCheck, IconCopy, IconStop, IconWarning } from "./icons";
import { MediaCard } from "./MediaCard";
import { Avatar, formatTime, type ChatBrand } from "./primitives";

/** A single user/assistant bubble with media, stopped-by-user flag and copy. */
export function MessageBubble({ message, brand }: { message: ChatMessage; brand?: ChatBrand }) {
  const isUser = message.role === "user";
  const hasMedia = !!message.media?.length;
  const [copied, setCopied] = useState(false);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard may be blocked */
    }
  }, [message.text]);

  return (
    <div className="chat-msg" style={{ alignSelf: isUser ? "flex-end" : "flex-start", maxWidth: "92%", display: "flex", flexDirection: "column", alignItems: isUser ? "flex-end" : "flex-start", gap: "0.2rem" }}>
      {!isUser && <Avatar brand={brand} />}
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
            <div style={{ background: "var(--chat-primary)", color: "var(--chat-primary-contrast)", borderRadius: 12, padding: "0.5rem 0.75rem", fontSize: "0.875rem", lineHeight: 1.4, wordBreak: "break-word", whiteSpace: "pre-wrap" }}>
              {message.text}
            </div>
          )}
        </>
      ) : (
        <>
          {message.text && (
            <div style={{ color: "var(--chat-text)", fontSize: "0.875rem", lineHeight: 1.5, wordBreak: "break-word", whiteSpace: "pre-wrap" }}>
              <FormattedText text={message.text} />
            </div>
          )}
          {message.stoppedByUser && (
            <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", fontSize: "0.68rem", color: "var(--chat-muted)", marginTop: "0.25rem" }}>
              <IconStop size={11} />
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
          <span style={{ fontSize: "0.68rem", color: "#c0392b", display: "flex", alignItems: "center", gap: "0.2rem" }}>
            <IconWarning size={11} />
            {message.error}
          </span>
        )}
      </div>
      <div className="chat-reveal" style={{ display: "flex", gap: "0.15rem", alignItems: "center" }}>
        <button type="button" aria-label={copied ? "Copied" : "Copy"} title={copied ? "Copied" : "Copy"} onClick={() => void copy()} style={actionBtnStyle}>
          {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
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
  color: "var(--chat-muted)",
  cursor: "pointer",
  transition: "background 0.15s ease, color 0.15s ease",
};