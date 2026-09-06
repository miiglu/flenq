import { useState } from "react";
import { Button, InlineNotification, Stack, TextInput, Tile } from "@carbon/react";
import { Add, Code, Edit, Save, TrashCan } from "@carbon/icons-react";
import { createScript, deleteScript, updateScript, type Script } from "~/lib/api";
import { useScriptsList } from "./hooks/useScripts";
import { ScriptCodeEditor } from "./property-renderers/ScriptCodeEditor";

/**
 * Library tab for Custom Scripts (opened from the Code icon on the inspector
 * rod/rail). Auto-opens in "write" mode: a fresh, unnamed script editor so you
 * can start typing immediately. Create/update/delete records land in the D1
 * `scripts` table; saved scripts appear in the palette's Scripts section and in
 * the Custom Script (`run_code`) block's library selector.
 */
export function ScriptsPanel({ refreshKey, onRefresh }: { refreshKey: number; onRefresh?: () => void }) {
  const scripts = useScriptsList(refreshKey);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [timeoutMs, setTimeoutMs] = useState(5000);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openNew = () => {
    setDraftId(null);
    setName("");
    setCode("");
    setTimeoutMs(5000);
    setError(null);
  };

  const openScript = (s: Script) => {
    setDraftId(s.id);
    setName(s.name);
    setCode(s.code);
    setTimeoutMs(s.timeoutMs);
    setError(null);
  };

  const canSave = name.trim().length > 0 && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      const trimmed = name.trim();
      if (draftId) {
        await updateScript(draftId, { name: trimmed, code, timeoutMs });
      } else {
        const created = await createScript({ name: trimmed, code, timeoutMs });
        setDraftId(created.id);
      }
      onRefresh?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await deleteScript(id);
      if (draftId === id) openNew();
      onRefresh?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", minWidth: 0 }}>
      <div style={{ padding: "0.75rem 1rem", borderBottom: "1px solid var(--cds-border-subtle-01)", display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0 }}>
        <div style={{ overflow: "hidden" }}>
          <h4 style={{ fontFamily: "Geist", fontWeight: 600, fontSize: "0.875rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", margin: 0 }}>Custom Scripts</h4>
          <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>Reusable JS — drag from the palette's Scripts section</span>
        </div>
        <Button kind="ghost" size="sm" renderIcon={Add} onClick={openNew}>New script</Button>
      </div>
      <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden", padding: "0.75rem" }}>
        <Stack gap={4}>
          <Tile style={{ padding: "0.75rem" }}>
            <Stack gap={3}>
              <TextInput id="scripts-name" labelText="Script name" placeholder="e.g. Score the email" value={name} onChange={(e) => setName((e.target as HTMLInputElement).value)} />
              <div>
                <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: "0 0 0.25rem" }}>Code (JS)</p>
                <ScriptCodeEditor value={code} language="js" placeholder="return { result: input };" onChange={(next) => setCode(next)} />
              </div>
              <div style={{ display: "flex", gap: "0.75rem", alignItems: "flex-end" }}>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--cds-text-secondary)", display: "block", marginBottom: "0.25rem" }}>Timeout (ms)</label>
                  <input
                    type="number"
                    min={100}
                    max={60000}
                    step={100}
                    value={timeoutMs}
                    onChange={(e) => setTimeoutMs(Number((e.target as HTMLInputElement).value))}
                    style={{ width: "100%", fontSize: "0.875rem", padding: "6px 8px", border: "1px solid var(--cds-border-subtle-01)", borderRadius: 4, background: "var(--cds-field-01)", color: "var(--cds-text-primary)", boxSizing: "border-box" }}
                  />
                </div>
                <Button kind="secondary" size="sm" renderIcon={Save} onClick={save} disabled={!canSave}>
                  {draftId ? "Save changes" : "Create script"}
                </Button>
              </div>
            </Stack>
          </Tile>
          {error && <InlineNotification kind="error" title="Script error" subtitle={error} hideCloseButton lowContrast />}
          <div>
            <p style={{ fontSize: "0.875rem", fontWeight: 600, margin: "0 0 0.5rem" }}>Saved scripts</p>
            {scripts.length === 0 ? (
              <p style={{ fontSize: "0.8rem", color: "var(--cds-text-secondary)" }}>Nothing saved yet — write a script above and hit Create.</p>
            ) : (
              <Stack gap={2}>
                {scripts.map((s) => {
                  const active = draftId === s.id;
                  return (
                    <div
                      key={s.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.5rem",
                        border: `1px solid ${active ? "var(--cds-border-interactive)" : "var(--cds-border-subtle-01)"}`,
                        borderRadius: 4,
                        padding: "0.4rem 0.5rem",
                        background: "var(--cds-layer-02)",
                      }}
                    >
                      <Code size={16} style={{ flexShrink: 0 }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <p style={{ fontSize: "0.8rem", fontWeight: 600, margin: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.name}</p>
                        <p style={{ fontSize: "0.68rem", color: "var(--cds-text-secondary)", margin: 0 }}>{s.code.length} chars · {s.timeoutMs}ms</p>
                      </div>
                      <Button kind="ghost" size="sm" renderIcon={Edit} iconDescription="Edit script" tooltipPosition="top" hasIconOnly onClick={() => openScript(s)} />
                      <Button kind="danger--ghost" size="sm" renderIcon={TrashCan} iconDescription="Delete script" tooltipPosition="top" hasIconOnly onClick={() => remove(s.id)} />
                    </div>
                  );
                })}
              </Stack>
            )}
          </div>
        </Stack>
      </div>
    </div>
  );
}