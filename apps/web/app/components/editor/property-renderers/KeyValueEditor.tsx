import { useEffect, useRef, useState } from "react";
import { Button, TextInput, IconButton, Stack, Toggle } from "@carbon/react";
import { Add, TrashCan } from "@carbon/icons-react";
import type { Property } from "@flenq/shared";
import { CodeRenderer } from "./CodeRenderer";
import { BindingPicker } from "./BindingPicker";
import type { BindSource } from "./bindings";

type Row = { key: string; value: string };

function toRows(val: unknown): Row[] {
  if (!val) return [];
  if (typeof val === "string") {
    try {
      return toRows(JSON.parse(val));
    } catch {
      return [];
    }
  }
  if (typeof val === "object") {
    return Object.entries(val as Record<string, unknown>).map(([k, v]) => ({
      key: k,
      value: typeof v === "string" ? v : JSON.stringify(v),
    }));
  }
  return [];
}

function toObject(rows: Row[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) {
    if (r.key.trim() !== "") out[r.key.trim()] = r.value;
  }
  return out;
}

const defaultCodeProp = { type: "code", name: "values", displayName: "Values (JSON)", language: "json" } as const;

type CodeProp = { type: "code"; name: string; displayName: string; language: "json" };

/**
 * Production-grade field/value editor (Data Store `values` + Data change
 * `rowFilter`). Presents a field-name / value row list (no hand-written JSON)
 * where each value is bindable; a toggle exposes the raw JSON for power users;
 * both modes serialize to the same object the engine consumes.
 */
export function KeyValueEditor({
  value,
  onChange,
  nodeId,
  bindSources,
  title = "Values",
  description = "Each value can use a value from an earlier block in the flow.",
  bindable = true,
  codeProp = defaultCodeProp,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  nodeId: string;
  bindSources?: BindSource[];
  title?: string;
  description?: string;
  bindable?: boolean;
  codeProp?: CodeProp;
}) {
  const [raw, setRaw] = useState(false);
  const [rows, setRows] = useState<Row[]>(() => toRows(value));
  const lastSel = useRef<{ i: number; s: number; e: number } | null>(null);

  // Keep local rows in sync when the value changes externally (undo/redo, etc.)
  useEffect(() => {
    if (JSON.stringify(toObject(rows)) !== JSON.stringify(value ?? {})) {
      setRows(toRows(value));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const update = (next: Row[]) => {
    setRows(next);
    onChange(toObject(next));
  };

  const insertValue = (i: number, snippet: string) => {
    const cur = rows[i]?.value ?? "";
    const sel = lastSel.current && lastSel.current.i === i ? lastSel.current : null;
    const s = sel ? sel.s : cur.length;
    const e = sel ? sel.e : cur.length;
    const next = cur.slice(0, s) + snippet + cur.slice(e);
    const n = [...rows];
    n[i] = { ...n[i], value: next };
    update(n);
  };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: "0 0 0.25rem" }}>{title}</p>
        <Toggle
          id={`${nodeId}-values-raw`}
          labelText="Raw JSON"
          toggled={raw}
          onToggle={(c) => {
            setRaw(c);
            if (!c) setRows(toRows(value));
          }}
          size="sm"
        />
      </div>
      {raw ? (
        <CodeRenderer
          prop={codeProp}
          value={typeof value === "string" ? value : JSON.stringify(value ?? {}, null, 2)}
          onChange={onChange}
          nodeId={nodeId}
        />
      ) : (
        <>
          <Stack gap={3}>
        {rows.length === 0 && (
          <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>No fields yet — add one below.</p>
        )}
        {rows.map((r, i) => (
          <div key={i} style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
            <TextInput
              id={`${nodeId}-k-${i}`}
              labelText=""
              placeholder="field"
              value={r.key}
              onChange={(e) => {
                const n = [...rows];
                n[i] = { ...r, key: (e.target as HTMLInputElement).value };
                update(n);
              }}
              size="sm"
            />
            <TextInput
              id={`${nodeId}-v-${i}`}
              labelText=""
              placeholder="value"
              value={r.value}
              onChange={(e) => {
                const n = [...rows];
                n[i] = { ...r, value: (e.target as HTMLInputElement).value };
                update(n);
              }}
              onSelect={() => {
                const el = (document.getElementById(`${nodeId}-v-${i}`) as HTMLInputElement) ?? null;
                if (el) lastSel.current = { i, s: el.selectionStart ?? 0, e: el.selectionEnd ?? 0 };
              }}
              size="sm"
            />
            {bindable && bindSources && bindSources.length > 0 && (
              <BindingPicker sources={bindSources} onInsert={(snippet) => insertValue(i, snippet)} />
            )}
            <IconButton kind="ghost" label="Remove field" onClick={() => update(rows.filter((_, j) => j !== i))}>
              <TrashCan />
            </IconButton>
          </div>
        ))}
      </Stack>
      <Button
        kind="ghost"
        size="sm"
        renderIcon={Add}
        onClick={() => update([...rows, { key: "", value: "" }])}
        style={{ marginTop: "0.4rem" }}
      >
        Add field
      </Button>
      <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: "0.3rem 0 0" }}>
        {description}
      </p>
        </>
      )}
    </div>
  );
}
