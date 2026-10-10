import { memo, useContext } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Tile, IconButton } from "@carbon/react";
import {
  Calendar,
  Plug,
  Branch,
  Split,
  Time,
  DataBase,
  Book,
  Api,
  Screen,
  Search,
  ChatLaunch,
  Send,
  Document,
  AiGenerate,
  MachineLearning,
  Chip,
  FunctionMath,
  Flow,
  Hearing,
  DataTable,
  Image,
  ImageCopy,
  ReadingGlasses,
  OverflowMenuVertical,
  Checkmark,
  Close,
  Renew,
  WarningAlt,
} from "@carbon/icons-react";
import { BLOCK_TYPES } from "@flenq/shared";
import { NodeMenuContext } from "../nodeMenu";
import { TelegramBrand } from "../../TelegramBrand";
import { useTelegramStatus } from "../telegramStatus";

const iconMap: Record<string, React.ComponentType<{ size?: number }>> = {
  trigger_http_webhook: Plug,
  trigger_scheduler: Calendar,
  wait_for_inbound: Hearing,
  trigger_data_change: DataTable,
  condition: Branch,
  switch: Split,
  delay: Time,
  data_store: DataBase,
  http_request: Api,
  browser: Screen,
  chat_input: ChatLaunch,
  chat_output: Send,
  ai: AiGenerate,
  agent: Chip,
  vision: ReadingGlasses,
  image_gen: ImageCopy,
  memory: Book,
  media: Document,
  web_search: Search,
  telegram_input: TelegramBrand,
  telegram_output: TelegramBrand,
};

const groupColor: Record<string, string> = {
  trigger_http_webhook: "#14b8a6",
  trigger_scheduler: "#14b8a6",
  wait_for_inbound: "#14b8a6",
  trigger_data_change: "#14b8a6",
  condition: "#f59e0b",
  switch: "#f59e0b",
  delay: "#f59e0b",
  ai: "#8b5cf6",
  data_store: "#0ea5e9",
  http_request: "#0ea5e9",
  browser: "#ec4899",
  chat_input: "#14b8a6",
  chat_output: "#14b8a6",
  agent: "#8b5cf6",
  vision: "#8b5cf6",
  memory: "#0ea5e9",
  media: "#6366f1",
  web_search: "#14b8a6",
  telegram_input: "#229ED9",
  telegram_output: "#229ED9",
  custom: "#8b5cf6",
};

export const BaseNode = memo(function BaseNode(props: NodeProps) {
  const type = props.type ?? "unknown";
  const data = (props.data ?? {}) as {
    cases?: Array<{ name?: string }>;
    default?: string;
    fnKind?: string;
    execState?: "running" | "success" | "error";
    agentFocus?: number;
    /** Flow-audit findings for this block (editor merges them in render). */
    audit?: { errors: number; warnings: number; title: string };
  };
  // Function blocks reuse the palette logo: fx for a plain Function, Flow for a callable.
  const Icon =
    type === "custom"
      ? data.fnKind === "callable"
        ? Flow
        : FunctionMath
      : (iconMap[type] ?? MachineLearning);
  const accent = groupColor[type] ?? "#525252";
  const label = (props.data as { label?: string })?.label || type;
  const selected = props.selected;
  const execState = data.execState;
  const tg = useTelegramStatus();
  const isTelegramNode = props.type === "telegram_input" || props.type === "telegram_output";
  const inputs: string[] =
    (BLOCK_TYPES[type]?.inputs as Array<string> | undefined) ?? ["main"];
  const menu = useContext(NodeMenuContext);

  // Execution highlight (n8n-style): running = pulsing accent ring,
  // success = green glow, error = red glow.
  const execStyle: React.CSSProperties | undefined =
    execState === "success"
      ? { boxShadow: "0 0 0 2px #24a148, 0 0 12px rgba(36,161,72,0.45)", borderColor: "#24a148" }
      : execState === "error"
        ? { boxShadow: "0 0 0 2px #da1e28, 0 0 12px rgba(218,30,40,0.45)", borderColor: "#da1e28" }
        : execState === "running"
          ? {
              boxShadow: `0 0 0 2px ${accent}, 0 0 14px ${accent}`,
              borderColor: accent,
              animation: "flenq-exec-pulse 1.2s ease-in-out infinite",
            }
          : undefined;

  // Voice-builder focus pulse: a brief ring when the agent just acted on this
  // block (data.agentFocus set by the editor on {type:"graph"} apply/test).
  const agentFocusStyle: React.CSSProperties | undefined = data.agentFocus
    ? {
        boxShadow: `0 0 0 3px ${accent}, 0 0 20px ${accent}`,
        borderColor: accent,
        animation: "flenq-agent-pulse 1.2s ease-out 2",
      }
    : undefined;

  // Output handles: switch -> one per case name + default; condition -> Match/Else;
  // everything else -> single main output.
  const outputs: Array<{ id: string; label: string }> =
    type === "switch"
      ? [
          ...(data.cases ?? []).map((c, i) => ({ id: c.name ?? `case_${i}`, label: c.name ?? `case ${i + 1}` })),
          { id: data.default ?? "default", label: `Default (${data.default ?? "default"})` },
        ]
      : type === "condition"
        ? [
            { id: "true", label: "Match" },
            { id: "false", label: "Else" },
          ]
        : [{ id: "main", label: "out" }];

  return (
<Tile
      style={{
        minWidth: 180,
        padding: "0.75rem",
        position: "relative",
        borderLeft: `4px solid ${accent}`,
        borderColor: selected ? "var(--cds-focus)" : undefined,
        boxShadow: selected ? "0 0 0 1px var(--cds-focus)" : "0 1px 3px rgba(0,0,0,0.08)",
        transition: "box-shadow 150ms ease, border-color 150ms ease",
        ...execStyle,
        ...agentFocusStyle,
      }}
    >
      {/* Flow-audit badge — corner count: red = errors, amber = warnings.
          Hover lists the findings in plain language (docs/flow-audit-v1.md). */}
      {data.audit && (data.audit.errors > 0 || data.audit.warnings > 0) && (
        <div
          style={{
            position: "absolute",
            top: -8,
            left: -8,
            minWidth: 22,
            height: 22,
            padding: data.audit.errors > 0 ? "0 4px" : 0,
            borderRadius: 11,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: data.audit.errors > 0 ? "#da1e28" : "#f1c21b",
            border: `2px solid ${data.audit.errors > 0 ? "#da1e28" : "#f1c21b"}`,
            color: data.audit.errors > 0 ? "#ffffff" : "#000000",
            boxShadow: "0 1px 4px rgba(0,0,0,0.25)",
            zIndex: 3,
          }}
          title={data.audit.title}
        >
          {data.audit.errors > 0 ? (
            <span style={{ fontSize: "0.7rem", fontWeight: 700, lineHeight: 1 }}>{data.audit.errors}</span>
          ) : (
            <WarningAlt size={14} />
          )}
        </div>
      )}
      {/* Execution status badge — corner icon: ✓ success / ✕ error / ⏳ running */}
      {execState && (
        <div
          style={{
            position: "absolute",
            top: -8,
            right: -8,
            width: 22,
            height: 22,
            borderRadius: "50%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background:
              execState === "success" ? "#24a148" : execState === "error" ? "#da1e28" : "var(--cds-layer-02)",
            border: `2px solid ${
              execState === "success" ? "#24a148" : execState === "error" ? "#da1e28" : "var(--cds-focus)"
            }`,
            color: execState === "running" ? "var(--cds-text-primary)" : "#ffffff",
            boxShadow: "0 1px 4px rgba(0,0,0,0.25)",
            zIndex: 2,
          }}
          title={execState === "running" ? "Running" : execState === "success" ? "Completed" : "Failed"}
        >
          {execState === "success" ? (
            <Checkmark size={14} />
          ) : execState === "error" ? (
            <Close size={14} />
          ) : (
            <Renew size={14} style={{ animation: "flenq-badge-spin 1.2s linear infinite" }} />
          )}
        </div>
      )}
      {/* Telegram connection dot — flow-level bot wiring at a glance. */}
      {isTelegramNode && tg.connected && (
        <div
          style={{
            position: "absolute",
            bottom: -6,
            right: -6,
            width: 12,
            height: 12,
            borderRadius: "50%",
            background: "#24a148",
            border: "2px solid var(--cds-layer-01)",
            zIndex: 2,
          }}
          title={tg.botUsername ? `Telegram connected as @${tg.botUsername}` : "Telegram connected"}
        />
      )}
      {inputs.length > 0 && (
        <>
          <Handle type="target" position={Position.Left} style={{ background: accent, width: 8, height: 8 }} id={inputs[0]} />
          {inputs.slice(1).map((inp, i) => (
            <Handle
              key={inp}
              type="target"
              position={Position.Left}
              id={inp}
              style={{ top: `${((i + 2) / (inputs.length + 1)) * 100}%`, background: accent, width: 8, height: 8 }}
            />
          ))}
        </>
      )}
      <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 40,
              height: 40,
              borderRadius: "50%",
              border: `1px solid ${accent}`,
              color: accent,
              flexShrink: 0,
            }}
          >
            <Icon size={22} />
          </div>
          <div>
            <span style={{ fontFamily: "Geist", fontWeight: 600, fontSize: "0.875rem", lineHeight: "1.2" }}>{label}</span>
            {type === "custom" && data.fnKind === "callable" && (
              <span
                style={{
                  display: "block",
                  fontSize: "0.55rem",
                  fontWeight: 600,
                  marginTop: "0.15rem",
                  padding: "1px 5px",
                  borderRadius: 3,
                  background: "var(--cds-tag-background-purple)",
                  color: "var(--cds-text-primary)",
                  width: "fit-content",
                }}
              >
                agent tool
              </span>
            )}
          </div>
        </div>
        <IconButton
          size="sm"
          kind="ghost"
          label="Node actions"
          style={{ minWidth: 0, padding: 4 }}
          onClick={(e) => {
            e.stopPropagation();
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            menu.open(props.id ?? type, r.right, r.bottom);
          }}
        >
          <OverflowMenuVertical size={16} />
        </IconButton>
      </div>
      <div style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)", marginTop: "0.25rem" }}>{type}</div>
      {inputs.length > 1 && (
        <div style={{ fontSize: "0.65rem", color: "var(--cds-text-secondary)", marginTop: "0.15rem" }}>
          inputs: {inputs.join(", ")}
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem", marginTop: "0.5rem", alignItems: "flex-end" }}>
        {outputs.map((o, i) => (
          <div key={o.id} style={{ position: "relative", paddingRight: "0.5rem", fontSize: "0.7rem", color: "var(--cds-text-secondary)", textAlign: "right" }}>
            {o.label}
            <Handle
              type="source"
              id={o.id}
              position={Position.Right}
              style={{ top: "50%", background: accent, width: 8, height: 8, right: -6 }}
            />
            {i < outputs.length - 1 && <span style={{ display: "none" }} />}
          </div>
        ))}
      </div>
      <style>{`
        @keyframes flenq-exec-pulse {
          0%, 100% { box-shadow: 0 0 0 2px ${accent}, 0 0 6px ${accent}; }
          50% { box-shadow: 0 0 0 3px ${accent}, 0 0 18px ${accent}; }
        }
        @keyframes flenq-agent-pulse {
          0% { box-shadow: 0 0 0 0 ${accent}; }
          40%, 60% { box-shadow: 0 0 0 8px ${accent}, 0 0 24px ${accent}; }
          100% { box-shadow: 0 0 0 3px ${accent}, 0 0 16px ${accent}; }
        }
        @keyframes flenq-badge-spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </Tile>
  );
});
