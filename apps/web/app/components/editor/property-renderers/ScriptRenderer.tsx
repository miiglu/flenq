import { useCallback, useEffect, useRef, useState } from "react";
import { Button, InlineNotification, Modal, Stack, TextInput, Tile } from "@carbon/react";
import { Code, Save, Unlink } from "@carbon/icons-react";
import type { EditorView } from "@codemirror/view";
import { BLOCK_TYPES, type FlowNode } from "@flenq/shared";
import { createScript, updateScript } from "~/lib/api";
import { useScriptsList } from "../hooks/useScripts";
import { ScriptCodeEditor, insertAtCursor } from "./ScriptCodeEditor";
import { DeclaredOutputsRenderer } from "./DeclaredOutputsRenderer";
import { BindingPicker } from "./BindingPicker";
import type { BindSource } from "./bindings";

const CM_PLACEHOLDER = "return { ... }";

/**
 * Inspector for a Custom Script (`run_code`) block (spec §3.15). Shows whether
 * the node is bound to a saved script (`scriptId`) or an unsaved draft (inline
 * `code`). A saved script's body is loaded at runtime by the engine over the
 * `/internal/scripts/:id` bridge — the canvas copy is just the editor draft.
 * "Save to library" creates or updates the D1-backed script and binds it.
 *
 * The code body uses a CodeMirror 6 editor (line numbers, JS highlighting,
 * binding insert at the caret, Cmd/Ctrl+S to save). Declared outputs use the
 * standard DeclaredOutputsRenderer (auto-fill after Test), matching every other
 * block.
 */
export function ScriptRenderer({
  node,
  onChange,
  onRefreshScripts,
  bindSources,
  functionsRefreshKey,
  lastOutput,
}: {
  node: FlowNode;
  onChange: (patch: Partial<FlowNode>) => void;
  onRefreshScripts?: () => void;
  bindSources?: BindSource[];
  functionsRefreshKey?: number;
  lastOutput?: unknown;
}) {
  const cfg = node.config ?? {};
  const scripts = useScriptsList(functionsRefreshKey);
  const scriptId = cfg.scriptId as string | undefined;
  const bound = scripts.find((s) => s.id === scriptId);
  const code = (cfg.code as string) ?? "";
  const timeoutMs = (cfg.timeoutMs as number | undefined) ?? 5000;
  const def = BLOCK_TYPES[node.type];

  const [showSaveModal, setShowSaveModal] = useState(false);
  const [saveName, setSaveName] = useState(bound?.name ?? node.name ?? "My script");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const cmView = useRef<EditorView | null>(null);

  const patch = useCallback((name: string, value: unknown) => onChange({ config: { ...cfg, [name]: value } }), [cfg, onChange]);

  const save = async () => {
    const name = saveName.trim();
    if (!name) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (bound) {
        await updateScript(bound.id, { name, code, timeoutMs });
      } else {
        const created = await createScript({ name, code, timeoutMs });
        patch("scriptId", created.id);
        patch("label", name);
      }
      setShowSaveModal(false);
      onRefreshScripts?.();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  // Cmd/Ctrl+S saves without opening a browser save dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (showSaveModal) return;
        setShowSaveModal(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showSaveModal]);

  const unlink = () => {
    const next = { ...cfg };
    delete next.scriptId;
    onChange({ config: next });
  };

  const codeProps = (def?.properties ?? []).filter((p) => p.type === "code" && p.name === "code");
  const numberProps = (def?.properties ?? []).filter((p) => p.type === "number");

  return (
    <Stack gap={4}>
      <Tile style={{ padding: "0.6rem 0.75rem", background: "var(--cds-layer-02)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.6rem" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", minWidth: 0 }}>
            <Code size={18} />
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>{bound ? bound.name : "Unsaved draft"}</p>
              <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
                {bound ? "Saved custom script" : "Inline JS — save to reuse"}
              </p>
            </div>
          </div>
          <div style={{ display: "flex", gap: "0.25rem", flexShrink: 0 }}>
            {bound && (
              <Button kind="ghost" size="sm" renderIcon={Unlink} iconDescription="Unlink from saved script" tooltipPosition="bottom" hasIconOnly onClick={unlink} />
            )}
            <Button kind="secondary" size="sm" renderIcon={Save} onClick={() => setShowSaveModal(true)}>
              {bound ? "Save" : "Save to library"}
            </Button>
          </div>
        </div>
      </Tile>

      {bound ? (
        <InlineNotification
          kind="info"
          title="Saved script"
          subtitle="Editing the code here saves it back to the library. Runs execute the saved body via the engine API bridge — the canvas copy is just the editor draft."
          hideCloseButton
          lowContrast
        />
      ) : (
        <InlineNotification
          kind="info"
          title="Draft"
          subtitle="An unsaved script runs its inline code. Save it to the library to reuse it from the palette's Scripts section."
          hideCloseButton
          lowContrast
        />
      )}

      {codeProps.length > 0 && (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.25rem" }}>
            <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>Code (JS)</p>
            {bindSources && bindSources.length > 0 && (
              <BindingPicker sources={bindSources} onInsert={(snippet) => insertAtCursor(cmView.current, snippet)} />
            )}
          </div>
          <ScriptCodeEditor
            value={code}
            language="js"
            placeholder={CM_PLACEHOLDER}
            onChange={(next) => patch("code", next)}
            onReady={(view) => {
              cmView.current = view;
            }}
          />
        </div>
      )}

      {numberProps.map((prop) => (
        <div key={prop.name}>
          <label style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--cds-text-secondary)", display: "block", marginBottom: "0.25rem" }}>
            {prop.displayName}
          </label>
          <input
            type="number"
            min={prop.min}
            max={prop.max}
            step={prop.step ?? 100}
            value={timeoutMs}
            onChange={(e) => patch(prop.name, Number((e.target as HTMLInputElement).value))}
            style={{ width: "100%", fontSize: "0.875rem", padding: "6px 8px", border: "1px solid var(--cds-border-subtle-01)", borderRadius: 4, background: "var(--cds-field-01)", color: "var(--cds-text-primary)", boxSizing: "border-box" }}
          />
          {prop.description && <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: "0.25rem 0 0" }}>{prop.description}</p>}
        </div>
      ))}

      <DeclaredOutputsRenderer
        value={cfg.declaredOutputs}
        onChange={(v) => patch("declaredOutputs", v)}
        lastOutput={lastOutput}
      />

      <Modal
        open={showSaveModal}
        size="md"
        onRequestClose={() => setShowSaveModal(false)}
        onRequestSubmit={save}
        modalHeading={bound ? "Update script" : "Save script to library"}
        primaryButtonText={bound ? "Save" : "Create"}
        secondaryButtonText="Cancel"
        primaryButtonDisabled={saving || !saveName.trim()}
      >
        <TextInput
          id={`${node.id}-save-script-name`}
          labelText="Script name"
          placeholder="e.g. Score the email"
          value={saveName}
          onChange={(e) => setSaveName((e.target as HTMLInputElement).value)}
        />
        <div style={{ marginTop: "0.75rem" }}>
          <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: "0 0 0.25rem" }}>Code preview</p>
          <div style={{ maxHeight: 140, overflow: "auto", border: "1px solid var(--cds-border-subtle-01)", borderRadius: 4, background: "var(--cds-layer-02)", padding: "0.5rem" }}>
            <pre style={{ margin: 0, fontSize: "0.72rem", fontFamily: '"Geist Mono", monospace', whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{code || "(empty)"}</pre>
          </div>
        </div>
        <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", marginTop: "0.5rem" }}>
          {code.length} chars · {timeoutMs}ms timeout. Reusable from the palette's Scripts section.
        </p>
        {saveError && (
          <InlineNotification kind="error" title="Save failed" subtitle={saveError} hideCloseButton lowContrast />
        )}
      </Modal>
    </Stack>
  );
}