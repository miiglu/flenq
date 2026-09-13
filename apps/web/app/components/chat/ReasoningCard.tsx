import { useState } from "react";
import { IconCheck } from "./icons";
import { Spinner } from "./primitives";

/**
 * Live chain-of-thought as a compact card (mirrors the editor's reasoning card):
 * spinner while the model thinks, green check when the answer lands, trace hidden
 * behind a click — reasoning reads as a UI element, never loose text with a cursor.
 */
export function ReasoningCard({ reasoning, active }: { reasoning: string; active: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <div style={{ alignSelf: "flex-start", maxWidth: "92%", minWidth: 0, display: "flex", flexDirection: "column", gap: "0.25rem", width: "min(92%, 560px)" }}>
      <div
        style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.35rem 0.6rem", borderRadius: 8, background: "var(--chat-surface)", border: "1px solid var(--chat-border)", fontSize: "0.8rem", cursor: "pointer" }}
        onClick={() => setOpen((v) => !v)}
        title={open ? "Hide reasoning" : "Show reasoning"}
      >
        {active ? <Spinner /> : <IconCheck size={14} color="var(--chat-primary)" />}
        <span style={{ fontWeight: 600, whiteSpace: "nowrap" }}>Reasoning</span>
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--chat-muted)", fontSize: "0.75rem" }}>
          {active ? "Thinking…" : "Done"}
        </span>
      </div>
      {open && reasoning && (
        <div style={{ padding: "0.5rem 0.6rem", borderRadius: 8, background: "var(--chat-bg)", border: "1px solid var(--chat-border)", fontSize: "0.76rem", lineHeight: 1.5, color: "var(--chat-muted)", fontStyle: "italic", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
          {reasoning}
        </div>
      )}
    </div>
  );
}