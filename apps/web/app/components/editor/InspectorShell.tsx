import { Button } from "@carbon/react";
import { ChevronLeft, ChevronRight, Settings, FunctionMath, Code, Chat, Locked, Unlocked } from "@carbon/icons-react";
import { PropertyInspector } from "./PropertyInspector";
import { ChatPanel } from "./ChatPanel";
import { FunctionsPanel } from "./FunctionsPanel";
import { ScriptsPanel } from "./ScriptsPanel";
import type { FlowNode, AuditFinding } from "@flenq/shared";
import type { BindSource } from "./property-renderers/bindings";

type Tab = "props" | "functions" | "scripts" | "chat";

export function InspectorShell({
  collapsed,
  locked,
  tab,
  node,
  bindSources,
  functionsRefreshKey,
  lastOutput,
  onCollapse,
  onExpand,
  onToggleLock,
  onTabChange,
  onChange,
  onDelete,
  onImportNode,
  onTest,
  onEditFunction,
  onDeleteFunction,
  flowId,
  hasWebChat,
  chatSessionId,
  chatInstanceId,
  chatRunError,
  livePageUrl,
  onRefreshScripts,
  telegram,
  onConnectTelegram,
  findings,
}: {
  collapsed: boolean;
  locked: boolean;
  tab: Tab;
  node: FlowNode | null;
  bindSources: BindSource[];
  functionsRefreshKey: number;
  lastOutput?: unknown;
  onCollapse: () => void;
  onExpand: () => void;
  onToggleLock: () => void;
  onTabChange: (tab: Tab) => void;
  onChange: (patch: Partial<FlowNode>) => void;
  onDelete: () => void;
  onImportNode: (n: FlowNode) => void;
  onTest: (id: string) => void;
  onEditFunction: (id: string, name: string) => void;
  onDeleteFunction: (id: string) => void;
  flowId?: string;
  hasWebChat?: boolean;
  chatSessionId?: string | null;
  chatInstanceId?: string | null;
  chatRunError?: string | null;
  livePageUrl?: string | null;
  onRefreshScripts?: () => void;
  telegram?: { connected: boolean; botUsername: string | null } | null;
  onConnectTelegram?: () => void;
  /** Flow-audit findings for the selected node (docs/flow-audit-v1.md). */
  findings?: AuditFinding[];
}) {
  if (collapsed) {
    return (
      <>
        <style>{`@keyframes inspectorRodIn { from { opacity:0; transform: translateY(-50%) scale(0.92); } to { opacity:1; transform: translateY(-50%) scale(1); } } @keyframes inspectorPanelIn { from { opacity:0; transform: translateX(12px); } to { opacity:1; transform: translateX(0); } }`}</style>
        <div
          style={{
            position: "fixed",
            right: 12,
            top: "50%",
            transform: "translateY(-50%)",
            width: 48,
            background: "var(--cds-layer-01)",
            border: "1px solid var(--cds-border-subtle-01)",
            borderRadius: 24,
            boxShadow: "0 2px 6px rgba(0,0,0,0.12)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            padding: "8px 0",
            gap: 8,
            zIndex: 6,
            animation: "inspectorRodIn 220ms cubic-bezier(0.2,0,0,1)",
            transition: "transform 220ms cubic-bezier(0.2,0,0,1), opacity 220ms",
          }}
        >
          <Button kind="ghost" size="sm" hasIconOnly iconDescription="Expand inspector" tooltipPosition="bottom" tooltipAlignment="center" renderIcon={ChevronLeft} onClick={onExpand} />
          <div style={{ width: 24, height: 1, background: "var(--cds-border-subtle-01)", margin: "2px 0" }} />
          <Button kind={tab === "props" ? "primary" : "ghost"} size="sm" hasIconOnly iconDescription="Properties" tooltipPosition="bottom" tooltipAlignment="center" renderIcon={Settings} onClick={() => { onTabChange("props"); onExpand(); }} style={{ borderRadius: "50%" }} />
          <Button kind={tab === "functions" ? "primary" : "ghost"} size="sm" hasIconOnly iconDescription="Functions" tooltipPosition="bottom" tooltipAlignment="center" renderIcon={FunctionMath} onClick={() => { onTabChange("functions"); onExpand(); }} style={{ borderRadius: "50%" }} />
          <Button kind={tab === "chat" ? "primary" : "ghost"} size="sm" hasIconOnly iconDescription="Chat" tooltipPosition="bottom" tooltipAlignment="center" renderIcon={Chat} onClick={() => { onTabChange("chat"); onExpand(); }} style={{ borderRadius: "50%" }} />
          <Button kind={tab === "scripts" ? "primary" : "ghost"} size="sm" hasIconOnly iconDescription="Scripts" tooltipPosition="bottom" tooltipAlignment="center" renderIcon={Code} onClick={() => { onTabChange("scripts"); onExpand(); }} style={{ borderRadius: "50%" }} />
          <div style={{ width: 24, height: 1, background: "var(--cds-border-subtle-01)", margin: "2px 0" }} />
          <Button kind="ghost" size="sm" hasIconOnly iconDescription={locked ? "Unlock inspector" : "Lock inspector"} tooltipPosition="bottom" tooltipAlignment="center" renderIcon={locked ? Locked : Unlocked} onClick={onToggleLock} style={{ borderRadius: "50%" }} />
        </div>
      </>
    );
  }

  const isScript = node?.type === "run_code";
  const isWide = isScript || tab === "scripts";

  return (
    <>
      <style>{`@keyframes inspectorPanelIn { from { opacity:0; transform: translateX(12px); } to { opacity:1; transform: translateX(0); } } .inspector-rod-tooltip { z-index: 9999 !important; }`}</style>
      <div
        style={{
          width: isWide ? 680 : 460,
          display: "flex",
          flexShrink: 0,
          borderLeft: "1px solid var(--cds-border-subtle-01)",
          background: "var(--cds-layer-01)",
          overflow: "visible",
          animation: "inspectorPanelIn 220ms cubic-bezier(0.2,0,0,1)",
          transition: "width 220ms cubic-bezier(0.2,0,0,1), transform 220ms cubic-bezier(0.2,0,0,1)",
          position: "relative",
          zIndex: 7,
        }}
      >
        <div style={{ width: 48, display: "flex", flexDirection: "column", alignItems: "center", padding: "8px 0", gap: 8, borderRight: "1px solid var(--cds-border-subtle-01)", background: "var(--cds-layer-01)", flexShrink: 0, overflow: "visible", position: "relative", zIndex: 8 }}>
          <Button kind="ghost" size="sm" hasIconOnly iconDescription="Collapse inspector" tooltipPosition="bottom" tooltipAlignment="center" renderIcon={ChevronRight} onClick={onCollapse} />
          <div style={{ width: 24, height: 1, background: "var(--cds-border-subtle-01)", margin: "2px 0" }} />
          <Button kind={tab === "props" ? "primary" : "ghost"} size="sm" hasIconOnly iconDescription="Properties" tooltipPosition="bottom" tooltipAlignment="center" renderIcon={Settings} onClick={() => onTabChange("props")} style={{ borderRadius: "50%" }} />
          <Button kind={tab === "functions" ? "primary" : "ghost"} size="sm" hasIconOnly iconDescription="Functions" tooltipPosition="bottom" tooltipAlignment="center" renderIcon={FunctionMath} onClick={() => onTabChange("functions")} style={{ borderRadius: "50%" }} />
          <Button kind={tab === "chat" ? "primary" : "ghost"} size="sm" hasIconOnly iconDescription="Chat" tooltipPosition="bottom" tooltipAlignment="center" renderIcon={Chat} onClick={() => onTabChange("chat")} style={{ borderRadius: "50%" }} />
          <Button kind={tab === "scripts" ? "primary" : "ghost"} size="sm" hasIconOnly iconDescription="Scripts" tooltipPosition="bottom" tooltipAlignment="center" renderIcon={Code} onClick={() => onTabChange("scripts")} style={{ borderRadius: "50%" }} />
        </div>
        <div style={{ flex: 1, overflow: "hidden", display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0 }}>
          {tab === "chat" ? (
            <ChatPanel sessionId={chatSessionId ?? null} hasWebChat={!!hasWebChat} instanceId={chatInstanceId ?? null} runError={chatRunError ?? null} livePageUrl={livePageUrl ?? null} />
          ) : tab === "scripts" ? (
            <ScriptsPanel refreshKey={functionsRefreshKey} onRefresh={onRefreshScripts} />
          ) : tab === "functions" ? (
            <FunctionsPanel
              node={node}
              onChange={onChange}
              onEditFunction={onEditFunction}
              onDeleteFunction={onDeleteFunction}
              bindSources={bindSources}
              functionsRefreshKey={functionsRefreshKey}
            />
          ) : (
            <PropertyInspector
              node={node}
              bindSources={bindSources}
              functionsRefreshKey={functionsRefreshKey}
              lastOutput={lastOutput}
              onTest={onTest}
              onEditFunction={onEditFunction}
              onDeleteFunction={onDeleteFunction}
              onChange={onChange}
              onDelete={onDelete}
              onImportNode={onImportNode}
              onCollapse={onCollapse}
              flowId={flowId}
              onOpenChat={() => onTabChange("chat")}
              onRefreshScripts={onRefreshScripts}
              telegram={telegram}
              onConnectTelegram={onConnectTelegram}
              findings={findings}
            />
          )}
        </div>
      </div>
    </>
  );
}
