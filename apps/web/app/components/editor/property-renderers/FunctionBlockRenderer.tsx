import { useState } from "react";
import { Button, Modal, Stack, Tile } from "@carbon/react";
import { Edit, FunctionMath, TrashCan } from "@carbon/icons-react";
import { type FlowNode } from "@flenq/shared";
import { KeyValueEditor } from "./KeyValueEditor";
import { useFunctionsList } from "../hooks/useFunctions";
import type { BindSource } from "./bindings";

/**
 * Inspector for a Function (sub-flow) block. The function is fixed when the block
 * is dropped from the Functions palette, so there is no "pick a different function"
 * dropdown. We show the resolved function name, let the builder map inputs (sub-flow
 * args surfaced inside the sub-flow via `{{globals._input.*}}`) with a friendly
 * key/value editor, and expose Edit / Delete actions that operate on the function
 * itself (not on a block reference).
 */
export function FunctionBlockRenderer({
  node,
  onChange,
  onEditFunction,
  onDeleteFunction,
  bindSources,
}: {
  node: FlowNode;
  onChange: (patch: Partial<FlowNode>) => void;
  onEditFunction?: (fnId: string, fnName: string) => void;
  onDeleteFunction?: (fnId: string) => void;
  bindSources?: BindSource[];
}) {
  const cfg = node.config ?? {};
  const functions = useFunctionsList();
  const subFlow = cfg.subFlow as string | undefined;
  const fn = functions.find((f) => f.id === subFlow);
  const fnName = fn?.name ?? node.name ?? "Sub-flow";
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  const set = (name: string, v: unknown) => onChange({ config: { ...cfg, [name]: v } });

  return (
    <Stack gap={4}>
      <Tile style={{ padding: "0.6rem 0.75rem", background: "var(--cds-layer-02)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.6rem" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", minWidth: 0 }}>
            <FunctionMath size={18} />
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>{fnName}</p>
              <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>Function (sub-flow)</p>
            </div>
          </div>
          {subFlow && (
            <div style={{ display: "flex", gap: "0.25rem", flexShrink: 0 }}>
              {onEditFunction && (
                <Button
                  kind="ghost"
                  size="sm"
                  renderIcon={Edit}
                  iconDescription="Edit function"
                  tooltipPosition="bottom"
                  hasIconOnly
                  onClick={() => onEditFunction(subFlow, fnName)}
                />
              )}
              {onDeleteFunction && (
                <Button
                  kind="danger--ghost"
                  size="sm"
                  renderIcon={TrashCan}
                  iconDescription="Delete function"
                  tooltipPosition="bottom"
                  hasIconOnly
                  onClick={() => setShowDeleteModal(true)}
                />
              )}
            </div>
          )}
        </div>
      </Tile>
      <KeyValueEditor
        value={cfg.inputs}
        onChange={(v) => set("inputs", v)}
        nodeId={node.id}
        bindSources={bindSources}
      />
      <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
        Outputs from every node in the sub-flow are available downstream under this block.
      </p>
      <Modal
        open={showDeleteModal}
        size="sm"
        onRequestClose={() => setShowDeleteModal(false)}
        onRequestSubmit={() => {
          if (subFlow && onDeleteFunction) onDeleteFunction(subFlow);
          setShowDeleteModal(false);
        }}
        modalHeading="Delete function"
        primaryButtonText="Delete"
        secondaryButtonText="Cancel"
        danger
      >
        <p>
          This deletes the function &quot;{fnName}&quot; for good. Other blocks using it will lose their
          sub-flow reference.
        </p>
      </Modal>
    </Stack>
  );
}
