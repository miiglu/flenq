import { useState } from "react";
import { Search } from "@carbon/react";
import { Link } from "@carbon/icons-react";
import type { BindSource } from "./bindings";

const chip: React.CSSProperties = {
  fontSize: "0.7rem",
  padding: "2px 6px",
  border: "1px solid var(--cds-border-subtle-01)",
  borderRadius: 4,
  background: "var(--cds-layer-02)",
  color: "var(--cds-text-primary)",
  cursor: "pointer",
};

/**
 * Click-to-insert binding picker. Lists every upstream block and its output
 * fields; clicking one inserts the correct {{ step.<id>.<field> }} snippet so
 * the user never types the binding syntax by hand.
 */
export function BindingPicker({ sources, onInsert }: { sources: BindSource[]; onInsert: (snippet: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");

  if (sources.length === 0) return null;

  const filtered = sources.filter(
    (s) => s.label.toLowerCase().includes(q.toLowerCase()) || s.id.toLowerCase().includes(q.toLowerCase()),
  );

  return (
    <div style={{ position: "relative", display: "inline-block" }}>
      <button
        type="button"
        title="Insert a value from an earlier block"
        onClick={() => setOpen((o) => !o)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 4,
          fontSize: "0.7rem",
          padding: "2px 6px",
          border: "1px solid var(--cds-border-subtle-01)",
          borderRadius: 4,
          background: "var(--cds-layer-02)",
          color: "var(--cds-text-primary)",
          cursor: "pointer",
        }}
      >
        <Link size={14} /> Bind
      </button>
      {open && (
        <div
          style={{
            position: "absolute",
            right: 0,
            top: "115%",
            zIndex: 1000,
            width: 264,
            background: "var(--cds-layer-01)",
            border: "1px solid var(--cds-border-subtle-01)",
            borderRadius: 4,
            padding: 8,
            boxShadow: "0 4px 12px rgba(0,0,0,0.25)",
          }}
        >
          <Search
            size="sm"
            placeholder="Search blocks"
            value={q}
            onChange={(e) => setQ((e.target as HTMLInputElement).value)}
            labelText="Search blocks"
          />
          <div style={{ maxHeight: 224, overflowY: "auto", marginTop: 6 }}>
            {filtered.length === 0 && (
              <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>No blocks found.</p>
            )}
            {filtered.map((s) => (
              <div key={s.id} style={{ marginBottom: 6 }}>
                <div style={{ fontSize: "0.7rem", fontWeight: 600 }}>
                  {s.label} <span style={{ color: "var(--cds-text-secondary)", fontWeight: 400 }}>({s.id})</span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 3 }}>
                  <button
                    type="button"
                    style={chip}
                    onClick={() => {
                      onInsert(`{{ step.${s.id} }}`);
                      setOpen(false);
                    }}
                  >
                    entire output
                  </button>
                  {s.fields.map((f) => (
                    <button
                      key={f}
                      type="button"
                      style={chip}
                      onClick={() => {
                        onInsert(`{{ step.${s.id}.${f} }}`);
                        setOpen(false);
                      }}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
