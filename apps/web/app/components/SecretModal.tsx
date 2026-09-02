import { useEffect, useState } from "react";
import { Modal, TextInput, Stack, Button, InlineNotification } from "@carbon/react";
import { View, ViewOff } from "@carbon/icons-react";
import { listAgents } from "~/lib/api";
import { currentUser } from "~/lib/auth";

export function SecretModal({
  open,
  onClose,
  onSave,
  initial,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (payload: { name: string; value: string; scope: string }) => Promise<void>;
  initial?: { id: string; name: string; scope?: string };
}) {
  const isEdit = !!initial;
  const [name, setName] = useState(initial?.name ?? "");
  const [value, setValue] = useState("");
  const [showValue, setShowValue] = useState(false);
  const [scope, setScope] = useState<"generic" | "dedicated">("generic");
  const [flows, setFlows] = useState<string[]>([]);
  const [flowList, setFlowList] = useState<Array<{ id: string; name: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? "");
    setValue("");
    setShowValue(false);
    const raw = initial?.scope ?? "generic";
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        setScope("dedicated");
        setFlows(arr);
      } else {
        setScope("generic");
        setFlows([]);
      }
    } catch {
      setScope(raw === "generic" ? "generic" : "dedicated");
      setFlows([]);
    }
    setError(null);
    if (open) {
      listAgents()
        .then((rows) => setFlowList((rows as Array<{ id: string; name: string }>).map((r) => ({ id: r.id, name: r.name }))))
        .catch(() => {});
    }
  }, [open, initial]);

  const handleSave = async () => {
    if (!name.trim() || (!isEdit && !value.trim())) {
      setError("Name and value required");
      return;
    }
    if (scope === "dedicated" && flows.length === 0) {
      setError("Pick at least one flow for dedicated scope");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const scopeVal = scope === "generic" ? "generic" : JSON.stringify(flows);
      await onSave({ name: name.trim(), value: value.trim(), scope: scopeVal });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      size="sm"
      onRequestClose={onClose}
      onRequestSubmit={handleSave}
      modalHeading={isEdit ? "Update vault key" : "Add vault key"}
      primaryButtonText={isEdit ? "Update" : "Save"}
      secondaryButtonText="Cancel"
      primaryButtonDisabled={busy || !name.trim() || (!isEdit && !value.trim())}
    >
      <Stack gap={4}>
        <TextInput id="secret-name-modal" labelText="Name" placeholder="brave_api_key" helperText="Use as {{ secret:name }} in any block" value={name} onChange={(e) => setName((e.target as HTMLInputElement).value)} disabled={isEdit} />
        <div style={{ position: "relative" }}>
          <TextInput
            id="secret-value-modal"
            labelText={isEdit ? "New value (leave blank to keep)" : "Value"}
            type={showValue ? "text" : "password"}
            placeholder="••••••••"
            value={value}
            onChange={(e) => setValue((e.target as HTMLInputElement).value)}
            helperText="Encrypted per-owner, never returned"
          />
          <Button
            kind="ghost"
            size="sm"
            hasIconOnly
            iconDescription={showValue ? "Hide" : "Reveal"}
            tooltipPosition="bottom"
            renderIcon={showValue ? ViewOff : View}
            onClick={() => setShowValue((v) => !v)}
            style={{ position: "absolute", right: 4, top: 24 }}
          />
        </div>
        <div>
          <p style={{ fontSize: "0.75rem", fontWeight: 600, marginBottom: "0.4rem" }}>Scope</p>
          <div style={{ display: "flex", gap: "0.4rem" }}>
            <button type="button" onClick={() => setScope("generic")} style={{ padding: "4px 10px", borderRadius: 4, border: scope === "generic" ? "1px solid var(--cds-focus)" : "1px solid var(--cds-border-subtle-01)", background: scope === "generic" ? "var(--cds-layer-02)" : "transparent", fontSize: "0.75rem" }}>
              Generic (any flow)
            </button>
            <button type="button" onClick={() => setScope("dedicated")} style={{ padding: "4px 10px", borderRadius: 4, border: scope === "dedicated" ? "1px solid var(--cds-focus)" : "1px solid var(--cds-border-subtle-01)", background: scope === "dedicated" ? "var(--cds-layer-02)" : "transparent", fontSize: "0.75rem" }}>
              Dedicated (pick flows)
            </button>
          </div>
          {scope === "dedicated" && (
            <div style={{ marginTop: "0.5rem", maxHeight: 160, overflowY: "auto", border: "1px solid var(--cds-border-subtle-01)", borderRadius: 4, padding: "0.4rem" }}>
              {flowList.length === 0 ? (
                <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>No flows yet — save a flow first</p>
              ) : (
                flowList.map((f) => (
                  <label key={f.id} style={{ display: "flex", alignItems: "center", gap: "0.4rem", padding: "0.25rem 0", fontSize: "0.75rem", cursor: "pointer" }}>
                    <input type="checkbox" checked={flows.includes(f.id)} onChange={(e) => (e.target.checked ? setFlows([...flows, f.id]) : setFlows(flows.filter((id) => id !== f.id)))} />
                    {f.name}
                  </label>
                ))
              )}
            </div>
          )}
        </div>
        {error && <InlineNotification kind="error" title="Save failed" subtitle={error} hideCloseButton lowContrast />}
      </Stack>
    </Modal>
  );
}
