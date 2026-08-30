import { useEffect, useRef, useState } from "react";
import { Button, Dropdown, IconButton, InlineNotification, Modal, Stack, TextInput, Tile } from "@carbon/react";
import { Add, Edit, FunctionMath, TrashCan } from "@carbon/icons-react";
import { parseFunctionInputs, getDeclaredFields, type InputFieldType } from "@flenq/shared";
import { type FlowNode } from "@flenq/shared";
import { KeyValueEditor } from "./KeyValueEditor";
import { BindingPicker } from "./BindingPicker";
import { useFunctionsList } from "../hooks/useFunctions";
import type { BindSource } from "./bindings";

/**
 * Inspector for a Function (sub-workflow) block. Mirrors n8n's Execute Sub-workflow
 * caller: automatic → selective → manual (see borrowed-baseline-spec.md §6.2).
 * - When the callee function has a declared schema (workflowInputs / jsonExample),
 *   the inspector auto-populates one row per declared field; each row is removable
 *   (selective) and its value is manual/binding. Missing schema fields can be added
 *   back via "Add field".
 * - When callee has no schema (passthrough), falls back to the friendly manual
 *   KeyValueEditor (arbitrary keys, Raw JSON toggle, binding picker) — same as
 *   Data Store's values field. Both modes persist to the same `config.inputs` so the
 *   engine's `callFlow { inputs }` → `globals._input` stays uniform.
 */
export function FunctionBlockRenderer({
  node,
  onChange,
  onEditFunction,
  onDeleteFunction,
  bindSources,
  functionsRefreshKey,
}: {
  node: FlowNode;
  onChange: (patch: Partial<FlowNode>) => void;
  onEditFunction?: (fnId: string, fnName: string) => void;
  onDeleteFunction?: (fnId: string) => void;
  bindSources?: BindSource[];
  functionsRefreshKey?: number;
}) {
  const cfg = node.config ?? {};
  const functions = useFunctionsList(undefined, functionsRefreshKey);
  const subFlow = cfg.subFlow as string | undefined;
  const fn = functions.find((f) => f.id === subFlow);
  const fnName = fn?.name ?? node.name ?? "Sub-flow";
  const fnKind = fn?.kind ?? "custom_block";
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const lastSel = useRef<{ k: string; s: number; e: number } | null>(null);

  const schema = parseFunctionInputs(fn?.inputs);
  const declared = getDeclaredFields(schema);
  const hasSchema = declared.length > 0;
  // `config.inputs` is the caller mapping; may be undefined / object / legacy string.
  const currentInputs: Record<string, unknown> =
    cfg.inputs && typeof cfg.inputs === "object" && !Array.isArray(cfg.inputs) ? (cfg.inputs as Record<string, unknown>) : {};

  const setInputs = (next: Record<string, unknown>) => onChange({ config: { ...cfg, inputs: next } });

  // No declared contract → true passthrough: sub-flow receives whatever
  // flows into this block. No keys to map; adding a schema on the function
  // switches this inspector to auto-populated, selective rows.
  if (!hasSchema) {
    const isPassthrough = schema.inputSource === "passthrough";
    return (
      <Stack gap={4}>
        <Tile style={{ padding: "0.6rem 0.75rem", background: "var(--cds-layer-02)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.6rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", minWidth: 0 }}>
              <FunctionMath size={18} />
              <div style={{ minWidth: 0 }}>
                <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>{fnName}</p>
                <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
                  Function (sub-flow) · {isPassthrough ? "accept all data" : "manual inputs"}
                </p>
              </div>
            </div>
            {subFlow && (
              <div style={{ display: "flex", gap: "0.25rem", flexShrink: 0 }}>
                {onEditFunction && (
                  <Button kind="ghost" size="sm" renderIcon={Edit} iconDescription="Edit function" tooltipPosition="bottom" hasIconOnly onClick={() => onEditFunction(subFlow, fnName)} />
                )}
                {onDeleteFunction && (
                  <Button kind="danger--ghost" size="sm" renderIcon={TrashCan} iconDescription="Delete function" tooltipPosition="bottom" hasIconOnly onClick={() => setShowDeleteModal(true)} />
                )}
              </div>
            )}
          </div>
        </Tile>
        {subFlow && <KindLabel fnKind={fnKind} />}
        {isPassthrough ? (
          <InlineNotification kind="info" title="Accept all data" subtitle="Whatever flows into this block is passed to the function as {{globals._input}}. No fields to map — add a schema on the function for auto-populated, selective inputs." hideCloseButton lowContrast />
        ) : (
          <>
            <KeyValueEditor value={cfg.inputs} onChange={(v) => setInputs((v as Record<string, unknown>) ?? {})} nodeId={node.id} bindSources={bindSources} />
            <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
          No input schema declared on this function. Add keys manually; each value can be a literal or a binding from an upstream block.
        </p>
            </>
        )}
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
          <p>This deletes the function &quot;{fnName}&quot; for good. Other blocks using it will lose their sub-flow reference.</p>
        </Modal>
      </Stack>
    );
  }

  // Schema-driven inspector: declared fields auto-populated, each removable (selective),
  // value per field is manual/binding. Mirrors n8n resourceMapper.
  const present = new Set(Object.keys(currentInputs));
  const declaredByName = new Map(declared.map((f) => [f.name, f] as const));
  const missing = declared.filter((f) => !present.has(f.name));

  const setFieldValue = (name: string, raw: string) => {
    setInputs({ ...currentInputs, [name]: raw });
  };

  const removeField = (name: string) => {
    const nxt = { ...currentInputs };
    delete nxt[name];
    setInputs(nxt);
  };

  const addField = (name: string) => {
    if (present.has(name)) return;
    setInputs({ ...currentInputs, [name]: "" });
  };

  const insertIntoField = (name: string, snippet: string) => {
    const cur = String(currentInputs[name] ?? "");
    const sel = lastSel.current && lastSel.current.k === name ? lastSel.current : null;
    const s = sel ? sel.s : cur.length;
    const e = sel ? sel.e : cur.length;
    setFieldValue(name, cur.slice(0, s) + snippet + cur.slice(e));
  };

  const typeLabel = (t: InputFieldType) => t;

  return (
    <Stack gap={4}>
      <Tile style={{ padding: "0.6rem 0.75rem", background: "var(--cds-layer-02)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.6rem" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", minWidth: 0 }}>
            <FunctionMath size={18} />
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>{fnName}</p>
              <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
                Function (sub-flow) · {declared.length} input{declared.length === 1 ? "" : "s"}
              </p>
            </div>
          </div>
          {subFlow && (
            <div style={{ display: "flex", gap: "0.25rem", flexShrink: 0 }}>
              {onEditFunction && (
                <Button kind="ghost" size="sm" renderIcon={Edit} iconDescription="Edit function" tooltipPosition="bottom" hasIconOnly onClick={() => onEditFunction(subFlow, fnName)} />
              )}
              {onDeleteFunction && (
                <Button kind="danger--ghost" size="sm" renderIcon={TrashCan} iconDescription="Delete function" tooltipPosition="bottom" hasIconOnly onClick={() => setShowDeleteModal(true)} />
              )}
            </div>
          )}
        </div>
      </Tile>

      {subFlow && <KindLabel fnKind={fnKind} />}

      {schema.inputSource === "jsonExample" && (
        <InlineNotification kind="info" title="Inputs inferred from JSON example" subtitle="Edit the function's JSON example to change fields." hideCloseButton lowContrast />
      )}

      <Stack gap={3}>
        {declared
          .filter((f) => present.has(f.name))
          .map((f) => (
            <div key={f.name} style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
              <div style={{ minWidth: 90, flexShrink: 0 }}>
                <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>{f.name}</p>
                <p style={{ fontSize: "0.65rem", color: "var(--cds-text-secondary)", margin: 0 }}>{typeLabel(f.type)}</p>
              </div>
              <TextInput
                id={`${node.id}-fn-${f.name}`}
                labelText=""
                placeholder="value"
                value={String(currentInputs[f.name] ?? "")}
                onChange={(e) => setFieldValue(f.name, (e.target as HTMLInputElement).value)}
                onSelect={() => {
                  const el = document.getElementById(`${node.id}-fn-${f.name}`) as HTMLInputElement | null;
                  if (el) lastSel.current = { k: f.name, s: el.selectionStart ?? 0, e: el.selectionEnd ?? 0 };
                }}
                size="sm"
              />
              {bindSources && bindSources.length > 0 && (
                <BindingPicker sources={bindSources} onInsert={(snippet) => insertIntoField(f.name, snippet)} />
              )}
              <IconButton kind="ghost" label={`Remove ${f.name}`} onClick={() => removeField(f.name)}>
                <TrashCan />
              </IconButton>
            </div>
          ))}
        {present.size === 0 && (
          <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>All inputs removed — the sub-flow will receive null for missing fields. Add one back below.</p>
        )}
      </Stack>

      {missing.length > 0 && (
        <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
          <Dropdown
            id={`${node.id}-fn-add`}
            titleText=""
            label="Add field"
            items={missing.map((f) => ({ id: f.name, text: `${f.name} (${f.type})` }))}
            itemToString={(i) => (i ? i.text : "")}
            onChange={({ selectedItem }) => {
              if (selectedItem?.id) addField(selectedItem.id);
            }}
            size="sm"
          />
          <Button kind="ghost" size="sm" onClick={() => missing.forEach((f) => addField(f.name))}>
            Add all
          </Button>
        </div>
      )}

      {missing.length === 0 && declared.length > 0 && (
        <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>All declared inputs mapped. Remove one to pass null for it.</p>
      )}

      <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
        Each value can be a literal or a value from an upstream block. Outputs from every node in the sub-flow are available downstream under this block.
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
        <p>This deletes the function &quot;{fnName}&quot; for good. Other blocks using it will lose their sub-flow reference.</p>
      </Modal>
    </Stack>
  );
}

function KindLabel({ fnKind }: { fnKind: "custom_block" | "callable" }) {
  const isCallable = fnKind === "callable";
  return (
    <Tile style={{ padding: "0.5rem 0.75rem", background: "var(--cds-layer-02)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.6rem" }}>
        <div style={{ minWidth: 0 }}>
          <p style={{ fontSize: "0.7rem", fontWeight: 600, margin: 0 }}>Used as</p>
          <p style={{ fontSize: "0.65rem", color: "var(--cds-text-secondary)", margin: 0 }}>
            {isCallable
              ? "The AI Agent can call this by name as a tool. Change it in the function's edit screen."
              : "A block you wire into a flow. Change it in the function's edit screen."}
          </p>
        </div>
        <span
          style={{
            fontSize: "0.65rem",
            fontWeight: 600,
            padding: "3px 7px",
            borderRadius: 4,
            border: "1px solid var(--cds-border-subtle-01)",
            background: "var(--cds-layer-01)",
            color: "var(--cds-text-primary)",
            flexShrink: 0,
          }}
        >
          {isCallable ? "Agent tool" : "Function"}
        </span>
      </div>
    </Tile>
  );
}
