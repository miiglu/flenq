import { useEffect, useState } from "react";
import { ComboBox, Tag } from "@carbon/react";
import { currentUser } from "~/lib/auth";

export function flowIdFromContext(): string | undefined {
  try {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get("agent");
    if (fromUrl) return fromUrl;
    const stored = localStorage.getItem("flenq-agent-id");
    if (stored) return stored;
  } catch {}
  return undefined;
}

export function SecretPicker({ value, onChange, flowId }: { value: string; onChange: (v: string) => void; flowId?: string }) {
  const [secrets, setSecrets] = useState<Array<{ id: string; name: string; scope?: string }>>([]);
  const resolvedFlowId = flowId ?? flowIdFromContext();
  useEffect(() => {
    fetch(`${import.meta.env.VITE_API_URL ?? "http://localhost:8789"}/secrets`, {
      headers: { "x-user-id": currentUser().id, "x-user-role": currentUser().role },
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setSecrets(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, []);

  // Filter to generic or dedicated for this flow
  const visible = secrets.filter((s) => {
    const scope = (s as { scope?: string }).scope ?? "generic";
    if (scope === "generic") return true;
    try {
      const arr = JSON.parse(scope);
      if (Array.isArray(arr)) return resolvedFlowId ? arr.includes(resolvedFlowId) : false;
    } catch {}
    return false;
  });
  // Auto-select single dedicated for this flow when empty
  useEffect(() => {
    if (value || !resolvedFlowId) return;
    const dedicated = visible.filter((s) => {
      const sc = (s as { scope?: string }).scope ?? "generic";
      try { const a = JSON.parse(sc); return Array.isArray(a) && a.includes(resolvedFlowId); } catch { return false; }
    });
    if (dedicated.length === 1) onChange(`{{ secret:${dedicated[0]!.name} }}`);
  }, [visible, value, resolvedFlowId]);

  const isSecretRef = value.startsWith("{{ secret:") && value.endsWith("}}");
  const currentName = isSecretRef ? value.slice(10, -2).trim() : "";

  const items = visible.map((s) => {
    const sc = (s as { scope?: string }).scope ?? "generic";
    let isDed = false;
    try { const a = JSON.parse(sc); isDed = Array.isArray(a); } catch { isDed = sc !== "generic"; }
    return { id: `{{ secret:${s.name} }}`, text: s.name, ded: isDed } as never;
  });

  const isPlainCustom = !isSecretRef && value && !visible.some((s) => s.name === value);
  const currentIsDed = (() => {
    const cur = visible.find((s) => s.name === currentName);
    if (!cur) return false;
    const sc = (cur as { scope?: string }).scope ?? "generic";
    try { const a = JSON.parse(sc); return Array.isArray(a); } catch { return sc !== "generic"; }
  })();
  const selectedForDisplay = isSecretRef
    ? { id: value, text: currentName, ded: currentIsDed } as never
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
        itemToString={(i) => (i ? (i as { text: string }).text : "")}
        itemToElement={(item: unknown) => {
          const it = item as { text: string; ded?: boolean };
          return <div style={{ display: "flex", justifyContent: "space-between", width: "100%", alignItems: "center" }}><span>{it.text}</span>{it.ded && <Tag type="blue" size="sm">dedicated</Tag>}</div>;
        }}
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
      {isSecretRef && <span style={{ fontSize: "0.65rem", color: "var(--cds-text-secondary)", display: "flex", gap: "0.4rem", alignItems: "center" }}>Attached: {currentName} {currentIsDed ? <Tag type="blue" size="sm">dedicated</Tag> : <Tag type="gray" size="sm">generic</Tag>}</span>}
      {isPlainCustom && <span style={{ fontSize: "0.65rem", color: "var(--cds-text-secondary)" }}>Custom value — consider adding to vault for reuse</span>}
    </div>
  );
}
