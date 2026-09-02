import { useEffect, useState } from "react";
import { ComboBox } from "@carbon/react";
import { currentUser } from "~/lib/auth";

export function SecretPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [secrets, setSecrets] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    fetch(`${import.meta.env.VITE_API_URL ?? "http://localhost:8789"}/secrets`, {
      headers: { "x-user-id": currentUser().id, "x-user-role": currentUser().role },
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setSecrets(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, []);

  const isSecretRef = value.startsWith("{{ secret:") && value.endsWith("}}");
  const currentName = isSecretRef ? value.slice(11, -2).trim() : "";

  const items = secrets.map((s) => ({ id: `{{ secret:${s.name} }}`, text: s.name }));

  const isPlainCustom = !isSecretRef && value && !secrets.some((s) => s.name === value);
  const selectedForDisplay = isSecretRef
    ? { id: value, text: currentName }
    : isPlainCustom
      ? { id: value, text: value as string }
      : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
      <ComboBox
        id="secret-picker"
        titleText=""
        placeholder="Pick vault key or type value"
        allowCustomValue
        items={items}
        itemToString={(i) => (i ? i.text : "")}
        selectedItem={selectedForDisplay as never}
        onChange={({ selectedItem }) => {
          if (selectedItem) onChange((selectedItem as { id: string }).id);
        }}
        onInputChange={(v) => {
          if (v === undefined) return;
          if (v.startsWith("{{ secret:")) onChange(v);
          else if (secrets.some((s) => s.name === v)) onChange(`{{ secret:${v} }}`);
          else onChange(v);
        }}
        size="sm"
      />
      {isSecretRef && <span style={{ fontSize: "0.65rem", color: "var(--cds-text-secondary)" }}>Attached: {currentName} (read-only vault id)</span>}
      {isPlainCustom && <span style={{ fontSize: "0.65rem", color: "var(--cds-text-secondary)" }}>Custom value — consider adding to vault for reuse</span>}
    </div>
  );
}
