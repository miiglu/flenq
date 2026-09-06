import { FunctionMath } from "@carbon/icons-react";
import { Tile } from "@carbon/react";
import { type FlowNode } from "@flenq/shared";
import { FunctionBlockRenderer } from "./property-renderers/FunctionBlockRenderer";
import type { BindSource } from "./property-renderers/bindings";

/**
 * Functions tab (opened from the Function icon on the inspector rod/rail).
 * When a Function (`custom`) node is selected it edits that block's sub-flow
 * mapping; otherwise it shows a "select a function node" prompt equivalent to
 * the Chat tab's empty state, so the icon is always a working selector instead
 * of a silently-dead duplicate of the Properties tab.
 */
export function FunctionsPanel({
  node,
  onChange,
  onEditFunction,
  onDeleteFunction,
  bindSources,
  functionsRefreshKey,
}: {
  node: FlowNode | null;
  onChange: (patch: Partial<FlowNode>) => void;
  onEditFunction?: (fnId: string, fnName: string) => void;
  onDeleteFunction?: (fnId: string) => void;
  bindSources?: BindSource[];
  functionsRefreshKey?: number;
}) {
  if (node?.type === "custom") {
    return (
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", padding: "0.75rem" }}>
        <FunctionBlockRenderer
          node={node}
          onChange={onChange}
          onEditFunction={onEditFunction}
          onDeleteFunction={onDeleteFunction}
          bindSources={bindSources}
          functionsRefreshKey={functionsRefreshKey}
        />
      </div>
    );
  }

  return (
    <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "0.75rem" }}>
      <Tile style={{ padding: "0.75rem" }}>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", marginBottom: "0.5rem" }}>
          <FunctionMath size={16} />
          <span style={{ fontWeight: 600, fontSize: "0.875rem" }}>Functions</span>
        </div>
        <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>
          Select a function node to edit here. Add a <strong>Function</strong> block to the canvas, then click it.
        </p>
      </Tile>
    </div>
  );
}