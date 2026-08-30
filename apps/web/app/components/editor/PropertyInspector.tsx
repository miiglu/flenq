import { useState } from "react";
import { Button, InlineNotification, Stack, Tile, Modal } from "@carbon/react";
import { TrashCan, Close, Download as ExportIcon, ImportExport, Edit } from "@carbon/icons-react";
import { BLOCK_TYPES } from "@flenq/shared";
import type { FlowNode } from "@flenq/shared";
import { PropertyRenderer } from "./property-renderers";
import { DataStoreRenderer } from "./property-renderers/DataStoreRenderer";
import type { BindSource } from "./property-renderers/bindings";

function exportNode(node: FlowNode) {
  const payload = { type: node.type, config: node.config, name: node.name, position: node.position };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${node.id}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function importNode(node: FlowNode, onImportNode: (n: FlowNode) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "application/json,.json";
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const type = parsed.type ?? node.type;
        if (!BLOCK_TYPES[type]) throw new Error(`Unknown block type: ${type}`);
        onImportNode({
          id: node.id,
          type,
          position: node.position,
          name: parsed.name ?? BLOCK_TYPES[type].displayName,
          config: parsed.config ?? {},
        });
      } catch (e) {
        alert(`Import failed: ${(e as Error).message}`);
      }
    };
    reader.readAsText(file);
  };
  input.click();
}

/**
 * Conditional field visibility based on block config.
 * e.g. trigger_scheduler in "cron" mode hides `fireAt`; "fireAt" hides `cron`.
 */
function isPropertyVisible(node: FlowNode, propName: string): boolean {
  const cfg = node.config ?? {};
  if (node.type === "trigger_scheduler") {
    const mode = cfg.mode ?? "cron";
    if (mode === "fireAt" && propName === "cron") return false;
    if (mode === "cron" && propName === "fireAt") return false;
  }
  if (node.type === "web_search") {
    const provider = (cfg.provider as string) ?? "brave";
    if (provider === "platform" && propName === "apiKey") return false;
    if (provider !== "google" && propName === "cx") return false;
  }
  return true;
}

export function PropertyInspector({
  node,
  onChange,
  onDelete,
  onCollapse,
  onImportNode,
  onEditFunction,
  onDeleteFunction,
  bindSources,
}: {
  node: FlowNode | null;
  onChange: (patch: Partial<FlowNode>) => void;
  onDelete: () => void;
  onCollapse?: () => void;
  onImportNode?: (node: FlowNode) => void;
  onEditFunction?: (fnId: string, fnName: string) => void;
  onDeleteFunction?: (fnId: string) => void;
  bindSources?: BindSource[];
}) {
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [pendingDeleteFnId, setPendingDeleteFnId] = useState<string | null>(null);

  if (!node) {
    return (
      <div style={{ width: 320, borderLeft: "1px solid var(--cds-border-subtle-01)", background: "var(--cds-layer-01)", padding: "0.75rem", flexShrink: 0, overflow: "hidden" }}>
        <Tile style={{ padding: "0.75rem" }}>
          <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>Select a node to edit its properties.</p>
        </Tile>
      </div>
    );
  }

  const def = BLOCK_TYPES[node.type];
  if (!def) {
    return (
      <div style={{ width: 320, borderLeft: "1px solid var(--cds-border-subtle-01)", padding: "0.75rem", flexShrink: 0 }}>
        <InlineNotification kind="error" title="Unknown block type" subtitle={node.type} hideCloseButton />
      </div>
    );
  }

  return (
    <div style={{ width: 320, display: "flex", flexDirection: "column", borderLeft: "1px solid var(--cds-border-subtle-01)", background: "var(--cds-layer-01)", flexShrink: 0, overflow: "hidden" }}>
      <div style={{ padding: "0.75rem 1rem", borderBottom: "1px solid var(--cds-border-subtle-01)", display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0 }}>
        <div style={{ overflow: "hidden" }}>
          <h4 style={{ fontFamily: "Geist", fontWeight: 600, fontSize: "0.875rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{def.displayName}</h4>
          <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>{node.type}</span>
        </div>
        <div style={{ display: "flex", gap: "0.25rem", flexShrink: 0 }}>
          {onCollapse && (
            <Button kind="ghost" size="sm" renderIcon={Close} iconDescription="Collapse inspector" tooltipPosition="bottom" hasIconOnly onClick={onCollapse} />
          )}
          <Button kind="ghost" size="sm" renderIcon={ExportIcon} iconDescription="Export node as JSON" tooltipPosition="bottom" hasIconOnly onClick={() => exportNode(node)} />
          {onImportNode && (
            <Button kind="ghost" size="sm" renderIcon={ImportExport} iconDescription="Import node from JSON" tooltipPosition="bottom" hasIconOnly onClick={() => importNode(node, onImportNode)} />
          )}
          <Button kind="danger--ghost" size="sm" renderIcon={TrashCan} iconDescription="Delete node" tooltipPosition="bottom" hasIconOnly onClick={onDelete} />
        </div>
      </div>
      <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden", padding: "0.75rem" }}>
        <Stack gap={4}>
          {node.type === "data_store" ? (
            <DataStoreRenderer node={node} onChange={onChange} bindSources={bindSources} />
          ) : (
            <>
              {def.properties
                .filter((prop) => isPropertyVisible(node, prop.name))
                .map((prop) => (
                  <PropertyRenderer
                    key={prop.name}
                    prop={prop}
                    value={node.config[prop.name]}
                    onChange={(v) => onChange({ config: { ...node.config, [prop.name]: v } })}
                    nodeId={node.id}
                    config={node.config}
                    bindSources={bindSources}
                  />
                ))}
              {def.properties.filter((prop) => isPropertyVisible(node, prop.name)).length === 0 && (
                <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>No configurable properties.</p>
              )}
            </>
          )}
          {node.type === "custom" && (node.config as Record<string, unknown>)?.subFlow && onEditFunction ? (
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <Button
                kind="secondary"
                size="sm"
                renderIcon={Edit}
                onClick={() => {
                  const fnId = (node.config as Record<string, unknown>).subFlow as string;
                  onEditFunction(fnId, node.name ?? "Function");
                }}
              >
                Edit Function
              </Button>
              {onDeleteFunction && (
                <Button
                  kind="danger--ghost"
                  size="sm"
                  renderIcon={TrashCan}
                  onClick={() => {
                    const fnId = (node.config as Record<string, unknown>).subFlow as string;
                    setPendingDeleteFnId(fnId);
                    setShowDeleteModal(true);
                  }}
                >
                  Delete
                </Button>
              )}
            </div>
          ) : null}
        </Stack>
      </div>
      <Modal
        open={showDeleteModal}
        size="sm"
        onRequestClose={() => { setShowDeleteModal(false); setPendingDeleteFnId(null); }}
        onRequestSubmit={() => {
          if (pendingDeleteFnId && onDeleteFunction) onDeleteFunction(pendingDeleteFnId);
          setShowDeleteModal(false);
          setPendingDeleteFnId(null);
        }}
        modalHeading="Delete function"
        primaryButtonText="Delete"
        secondaryButtonText="Cancel"
        danger
      >
        <p>Nodes using this function will lose their sub-flow reference.</p>
      </Modal>
    </div>
  );
}
