import { useState } from "react";
import { Button, IconButton, TextInput } from "@carbon/react";
import { Add, TrashCan } from "@carbon/icons-react";

export function DeclaredOutputsRenderer({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const list = Array.isArray(value) ? (value as Array<string | { path: string; label?: string }>) : [];
  const add = () => onChange([...list, { path: "", label: "" }]);
  const update = (i: number, patch: { path?: string; label?: string }) => {
    const next = [...list] as Array<{ path: string; label?: string } | string>;
    const cur = list[i];
    const curObj = typeof cur === "string" ? { path: cur, label: cur.split(".").pop() ?? cur } : (cur as { path: string; label?: string });
    next[i] = { path: patch.path ?? curObj.path, label: patch.label ?? curObj.label ?? curObj.path.split(".").pop()! };
    // If label equals path's last segment, store as string for brevity
    const normalized = (next as Array<{ path: string; label?: string }>).map((e) => {
      if (typeof e === "string") return e;
      if (e.label === e.path.split(".").pop()) return e.path;
      return e;
    });
    onChange(normalized);
  };
  const remove = (i: number) => onChange(list.filter((_, idx) => idx !== i));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      {list.length === 0 && <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>No declared outputs — add one to make it pickable before any run.</p>}
      {list.map((item, i) => {
        const obj = typeof item === "string" ? { path: item, label: item.split(".").pop() ?? item } : (item as { path: string; label?: string });
        return (
          <div key={i} style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
            <TextInput id={`decl-path-${i}`} labelText="" placeholder="path e.g. customField or headers.x-custom" value={obj.path} onChange={(e) => update(i, { path: (e.target as HTMLInputElement).value })} size="sm" style={{ flex: 1 }} />
            <TextInput id={`decl-label-${i}`} labelText="" placeholder="label" value={obj.label ?? ""} onChange={(e) => update(i, { label: (e.target as HTMLInputElement).value })} size="sm" style={{ flex: 1 }} />
            <IconButton kind="ghost" size="sm" label="Remove" onClick={() => remove(i)}>
              <TrashCan />
            </IconButton>
          </div>
        );
      })}
      <Button kind="ghost" size="sm" renderIcon={Add} onClick={add}>
        Add output
      </Button>
    </div>
  );
}
