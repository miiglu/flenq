import { useState } from "react";
import type { ToolCard as ToolCardData } from "~/lib/chatRuntime";
import { IconCheck, IconWarning } from "./icons";
import { humanize, Spinner } from "./primitives";

/**
 * Live tool call, surfaced as a compact pill: spinner while running → ✓/⚠ when
 * settled, humanized label + summary, click-to-expand arguments. Mirrors the
 * editor ChatPanel's tool cards, Carbon-free.
 */
export function ToolCard({ card }: { card: ToolCardData }) {
  const [expanded, setExpanded] = useState(false);
  const action = typeof card.args?.action === "string" ? card.args.action : "";
  const label = `${humanize(card.name)}${action ? ` · ${humanize(action)}` : ""}`;
  const err = card.status === "error";
  const ok = card.status === "ok";
  const clickable = !!card.args && Object.keys(card.args).length > 0;
  return (
    <div style={{ alignSelf: "flex-start", maxWidth: "92%", minWidth: 0, display: "flex", flexDirection: "column", gap: "0.25rem" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          padding: "0.35rem 0.6rem",
          borderRadius: 8,
          background: "var(--chat-surface)",
          border: "1px solid var(--chat-border)",
          fontSize: "0.8rem",
          cursor: clickable ? "pointer" : "default",
        }}
        onClick={() => clickable && setExpanded((v) => !v)}
        title={clickable ? "Click to toggle call arguments" : undefined}
      >
        {err ? <IconWarning size={14} color="var(--chat-text)" /> : ok ? <IconCheck size={14} color="var(--chat-primary)" /> : <Spinner />}
        <span style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{label}</span>
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--chat-muted)", fontSize: "0.75rem" }}>
          {err ? card.error ?? "Failed" : ok ? card.summary ?? "Done" : card.summary ?? "Running…"}
        </span>
      </div>
      {expanded && card.args && (
        <pre
          style={{
            margin: 0,
            padding: "0.5rem 0.6rem",
            borderRadius: 8,
            background: "var(--chat-bg)",
            border: "1px solid var(--chat-border)",
            fontSize: "0.7rem",
            lineHeight: 1.5,
            overflowX: "auto",
            maxWidth: "100%",
            color: "var(--chat-muted)",
          }}
        >
          {JSON.stringify(card.args, null, 2)}
        </pre>
      )}
    </div>
  );
}