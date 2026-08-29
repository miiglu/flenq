import { Button, InlineNotification, Stack, Tile } from "@carbon/react";
import { TrashCan, Save, Close } from "@carbon/icons-react";
import { BLOCK_TYPES } from "@flenq/shared";
import type { FlowNode } from "@flenq/shared";
import { PropertyRenderer } from "./property-renderers";

export function PropertyInspector({
  node,
  onChange,
  onDelete,
  onCollapse,
}: {
  node: FlowNode | null;
  onChange: (patch: Partial<FlowNode>) => void;
  onDelete: () => void;
  onCollapse?: () => void;
}) {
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
            <Button kind="ghost" size="sm" renderIcon={Close} iconDescription="Collapse inspector" hasIconOnly onClick={onCollapse} />
          )}
          <Button kind="danger--ghost" size="sm" renderIcon={TrashCan} iconDescription="Delete node" hasIconOnly onClick={onDelete} />
        </div>
      </div>
      <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden", padding: "0.75rem" }}>
        <Stack gap={4}>
          {def.properties.map((prop) => (
            <PropertyRenderer
              key={prop.name}
              prop={prop}
              value={node.config[prop.name]}
              onChange={(v) => onChange({ config: { ...node.config, [prop.name]: v } })}
              nodeId={node.id}
            />
          ))}
          {def.properties.length === 0 && (
            <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>No configurable properties.</p>
          )}
        </Stack>
      </div>
      <div style={{ padding: "0.75rem 1rem", borderTop: "1px solid var(--cds-border-subtle-01)", display: "flex", gap: "0.5rem" }}>
        <Button size="sm" renderIcon={Save} onClick={() => {}}>
          Save
        </Button>
      </div>
    </div>
  );
}
