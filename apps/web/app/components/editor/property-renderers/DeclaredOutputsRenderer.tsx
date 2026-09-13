import { useState } from "react";
import { Button, IconButton, TextInput, Tag, CodeSnippet, Tile } from "@carbon/react";
import { Add, TrashCan, ChevronDown, ChevronUp } from "@carbon/icons-react";

export function DeclaredOutputsRenderer({
  value,
  onChange,
  lastOutput,
  readOnly,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  lastOutput?: unknown;
  readOnly?: boolean;
}) {
  const list: string[] = Array.isArray(value)
    ? (value as Array<string | { path: string; label?: string }>).map((v) => (typeof v === "string" ? v : v.path)).filter((s) => typeof s === "string")
    : [];
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  const add = () => onChange([...list, ""]);
  const update = (i: number, path: string) => {
    const next = [...list];
    next[i] = path;
    onChange(next);
  };
  const remove = (i: number) => onChange(list.filter((_, idx) => idx !== i));

  const getLive = (path: string): { exists: boolean; preview: string; type: string; full?: string; count?: number } | null => {
    if (!path || !lastOutput || typeof lastOutput !== "object" || lastOutput === null) return null;
    const parts = path.split(".");
    let cur: unknown = lastOutput;
    for (const p of parts) {
      if (cur && typeof cur === "object" && p in (cur as Record<string, unknown>)) cur = (cur as Record<string, unknown>)[p];
      else return null;
    }
    if (cur === undefined) return null;
    if (cur === null) return { exists: true, preview: "null", type: "null" };
    if (Array.isArray(cur)) {
      const count = cur.length;
      const full = JSON.stringify(cur, null, 2);
      return { exists: true, preview: `[${count} items]`, type: "array", full, count };
    }
    const t = typeof cur;
    if (t === "string") return { exists: true, preview: (cur as string).slice(0, 40), type: "string", full: cur as string };
    if (t === "number" || t === "boolean") return { exists: true, preview: String(cur), type: t, full: String(cur) };
    if (t === "object") {
      const obj = cur as Record<string, unknown>;
      const count = Object.keys(obj).length;
      const full = JSON.stringify(cur, null, 2);
      return { exists: true, preview: `{ ${count} fields }`, type: "object", full, count };
    }
    return { exists: true, preview: String(cur).slice(0, 40), type: t, full: String(cur) };
  };

  const typeColor = (type: string): "green" | "blue" | "purple" | "gray" | "red" | "teal" => {
    if (type === "string") return "green";
    if (type === "number") return "blue";
    if (type === "boolean") return "purple";
    if (type === "object") return "teal";
    if (type === "array") return "blue";
    return "gray";
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      {!readOnly && (
        <div>
          <p style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--cds-text-primary)", margin: "0 0 0.15rem" }}>Declared outputs</p>
          <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
            Declare fields before any run, or <strong>Test this block</strong> to auto-fill from live output. Pickable downstream immediately.
          </p>
        </div>
      )}
      {!readOnly && list.length === 0 && <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>No declared outputs — add one or Test to auto-populate.</p>}
      {list.map((path, i) => {
        const live = getLive(path);
        const isExpanded = !!expanded[i];
        const isObject = live?.type === "object" || live?.type === "array";
        return (
          <Tile key={i} light style={{ padding: "0.5rem", border: "1px solid var(--cds-border-subtle-01)" }}>
            <div style={{ display: "flex", gap: "0.4rem", alignItems: "flex-start" }}>
              {readOnly ? (
                <p style={{ flex: 1, margin: 0, paddingTop: "0.15rem", fontFamily: "IBM Plex Mono, monospace", fontSize: "0.72rem", color: "var(--cds-text-primary)" }}>
                  {path || "(value)"}
                </p>
              ) : (
                <>
                  <TextInput
                    id={`decl-path-${i}`}
                    labelText=""
                    placeholder="path e.g. status or body.title"
                    value={path}
                    onChange={(e) => update(i, (e.target as HTMLInputElement).value)}
                    size="sm"
                    style={{ flex: 1 }}
                  />
                  <IconButton kind="ghost" size="sm" label="Remove" onClick={() => remove(i)} style={{ marginTop: "0.15rem" }}>
                    <TrashCan />
                  </IconButton>
                </>
              )}
            </div>
            {live ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", marginTop: "0.35rem" }}>
                <div style={{ display: "flex", gap: "0.35rem", alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "0.68rem", color: "var(--cds-text-secondary)" }}>Live:</span>
                  <span
                    title={live.full ?? live.preview}
                    style={{
                      fontSize: "0.7rem",
                      fontFamily: "IBM Plex Mono, monospace",
                      color: "var(--cds-text-primary)",
                      maxWidth: 150,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      background: "var(--cds-layer-01)",
                      padding: "0.1rem 0.3rem",
                      borderRadius: 3,
                    }}
                  >
                    {live.type === "string" ? `"${live.preview}"` : live.preview}
                  </span>
                  <Tag type={typeColor(live.type)} size="sm" style={{ margin: 0 }}>
                    {live.type}
                  </Tag>
                  {isObject && live.full && (
                    <IconButton
                      kind="ghost"
                      size="sm"
                      label={isExpanded ? "Collapse" : "Expand"}
                      onClick={() => setExpanded((p) => ({ ...p, [i]: !p[i] }))}
                    >
                      {isExpanded ? <ChevronUp /> : <ChevronDown />}
                    </IconButton>
                  )}
                </div>
                {isExpanded && live.full && (
                  <CodeSnippet type="multi" feedback="Copied" style={{ maxHeight: 120, overflow: "auto", fontSize: "0.68rem" }}>
                    {live.full.slice(0, 2000)}
                  </CodeSnippet>
                )}
              </div>
            ) : path ? (
              <p style={{ fontSize: "0.68rem", color: "var(--cds-text-secondary)", margin: "0.35rem 0 0", fontStyle: "italic" }}>Live: —</p>
            ) : null}
          </Tile>
        );
      })}
      {!readOnly && (
        <Button kind="ghost" size="sm" renderIcon={Add} onClick={add}>
          Add output
        </Button>
      )}
    </div>
  );
}
