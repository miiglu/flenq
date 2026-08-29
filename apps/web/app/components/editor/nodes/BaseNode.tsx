import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Tile } from "@carbon/react";
import {
  Calendar,
  Plug,
  Branch,
  Time,
  DataBase,
  Api,
  Screen,
  Chat,
  Document,
  AiGenerate,
  MachineLearning,
} from "@carbon/icons-react";

const iconMap: Record<string, React.ComponentType<{ size?: number }>> = {
  trigger_http_webhook: Plug,
  trigger_scheduler: Calendar,
  condition: Branch,
  delay: Time,
  data_store: DataBase,
  http_request: Api,
  browser: Screen,
  chat_input: Chat,
  chat_output: Chat,
  ai: AiGenerate,
  media: Document,
};

const groupColor: Record<string, string> = {
  trigger_http_webhook: "#14b8a6",
  trigger_scheduler: "#14b8a6",
  condition: "#f59e0b",
  delay: "#f59e0b",
  ai: "#8b5cf6",
  data_store: "#0ea5e9",
  http_request: "#0ea5e9",
  browser: "#ec4899",
  chat_input: "#14b8a6",
  chat_output: "#14b8a6",
  media: "#6366f1",
};

export const BaseNode = memo(function BaseNode(props: NodeProps) {
  const type = props.type ?? "unknown";
  const Icon = iconMap[type] ?? MachineLearning;
  const accent = groupColor[type] ?? "#525252";
  const label = (props.data as { label?: string })?.label ?? type;
  const selected = props.selected;

  return (
    <Tile
      style={{
        minWidth: 180,
        padding: "0.75rem",
        borderLeft: `4px solid ${accent}`,
        borderColor: selected ? "var(--cds-focus)" : undefined,
        boxShadow: selected ? "0 0 0 1px var(--cds-focus)" : "0 1px 3px rgba(0,0,0,0.08)",
        transition: "box-shadow 150ms ease, border-color 150ms ease",
      }}
    >
      <Handle type="target" position={Position.Left} style={{ background: accent, width: 8, height: 8 }} />
      <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
        <Icon size={16} />
        <span style={{ fontFamily: "Geist", fontWeight: 600, fontSize: "0.875rem", lineHeight: "1.2" }}>{label}</span>
      </div>
      <div style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)", marginTop: "0.25rem" }}>{type}</div>
      <Handle type="source" position={Position.Right} style={{ background: accent, width: 8, height: 8 }} />
    </Tile>
  );
});
