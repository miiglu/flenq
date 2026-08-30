import { useEffect, useRef, useState } from "react";
import { ChevronRight, ChevronDown } from "@carbon/icons-react";
import type { BindSource, BindNode } from "./bindings";

const row: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 4,
  width: "100%",
  textAlign: "left",
  fontSize: "0.7rem",
  padding: "3px 6px",
  border: "none",
  borderRadius: 4,
  background: "transparent",
  color: "var(--cds-text-primary)",
  cursor: "pointer",
};

/**
 * Click-to-insert binding picker with a drill-down output tree. Renders each
 * upstream block as an accordion section; object/array fields expand inline
 * with indentation, and clicking a leaf inserts the full dotted
 * `{{ step.<id>.<path> }}` binding. The whole output is always available too.
 *
 * The panel is position:fixed (anchored to the trigger button) so it never
 * clips inside the inspector's scroll container.
 */
export function BindingPicker({ sources, onInsert }: { sources: BindSource[]; onInsert: (snippet: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const w = 280;
    setPos({
      top: r.bottom + 4,
      left: Math.max(4, Math.min(r.right - w, window.innerWidth - w - 4)),
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
    };
  }, [open]);

  if (sources.length === 0) return null;

  const toggle = (key: string) => setExpanded((e) => ({ ...e, [key]: !e[key] }));
  const close = () => {
    setOpen(false);
    setQ("");
    setExpanded({});
    setPos(null);
  };
  const insert = (snippet: string) => {
    onInsert(snippet);
    close();
  };

  const query = q.trim().toLowerCase();
  const visible = sources.filter(
    (s) =>
      s.label.toLowerCase().includes(query) ||
      s.id.toLowerCase().includes(query) ||
      s.tree.some((n) => n.path.toLowerCase().includes(query) || n.label.toLowerCase().includes(query)),
  );

  return (
    <>
      <button
        ref={btnRef}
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
        <ChevronRight size={12} /> Bind
      </button>

      {open && pos && (
        <div
          ref={panelRef}
          style={{
            position: "fixed",
            top: pos.top,
            left: pos.left,
            zIndex: 2000,
            width: 280,
            maxHeight: 320,
            display: "flex",
            flexDirection: "column",
            background: "var(--cds-layer-01)",
            border: "1px solid var(--cds-border-subtle-01)",
            borderRadius: 6,
            boxShadow: "0 6px 20px rgba(0,0,0,0.3)",
            overflow: "hidden",
          }}
        >
          <div style={{ padding: 8, borderBottom: "1px solid var(--cds-border-subtle-01)" }}>
            <input
              type="text"
              placeholder="Search blocks or fields"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Search blocks"
              style={{
                width: "100%",
                fontSize: "0.7rem",
                padding: "4px 6px",
                border: "1px solid var(--cds-border-subtle-01)",
                borderRadius: 4,
                background: "var(--cds-field-01)",
                color: "var(--cds-text-primary)",
                boxSizing: "border-box",
              }}
            />
          </div>
          <div style={{ flex: 1, overflowY: "auto", padding: "6px 8px" }}>
            {visible.length === 0 && (
              <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)", margin: 0 }}>No matches.</p>
            )}
            {visible.map((s) => (
              <SourceSection
                key={s.id}
                source={s}
                query={query}
                expanded={expanded}
                toggle={toggle}
                onInsert={insert}
              />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function SourceSection({
  source,
  query,
  expanded,
  toggle,
  onInsert,
}: {
  source: BindSource;
  query: string;
  expanded: Record<string, boolean>;
  toggle: (key: string) => void;
  onInsert: (snippet: string) => void;
}) {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ fontSize: "0.7rem", fontWeight: 600, padding: "2px 4px" }}>
        {source.label}
        <span style={{ color: "var(--cds-text-secondary)", fontWeight: 400 }}>
          {" "}
          ({source.id})
        </span>
      </div>
      <button type="button" style={row} onClick={() => onInsert(`{{ step.${source.id} }}`)}>
        entire output
      </button>
      {source.tree.map((node) => (
        <TreeNode
          key={node.path}
          node={node}
          nodeId={source.id}
          query={query}
          expanded={expanded}
          toggle={toggle}
          onInsert={onInsert}
        />
      ))}
    </div>
  );
}

function TreeNode({
  node,
  nodeId,
  query,
  expanded,
  toggle,
  onInsert,
  depth = 0,
}: {
  node: BindNode;
  nodeId: string;
  query: string;
  expanded: Record<string, boolean>;
  toggle: (key: string) => void;
  onInsert: (snippet: string) => void;
  depth?: number;
}) {
  if (query && !matches(node, query)) return null;

  const indented = { paddingLeft: 6 + depth * 12 } as React.CSSProperties;

  // Object/array container: expand to reveal children.
  if (node.kind !== "field") {
    const isOpen = expanded[node.path] ?? false;
    const children = node.children ?? [];
    return (
      <div>
        <button
          type="button"
          style={{ ...row, ...indented }}
          onClick={() => toggle(node.path)}
          aria-expanded={isOpen}
        >
          <ChevronDown
            size={12}
            style={{
              transform: isOpen ? "rotate(0deg)" : "rotate(-90deg)",
              transition: "transform 0.12s ease",
              flexShrink: 0,
            }}
          />
          <span style={{ flex: 1 }}>{node.label}</span>
          <span style={{ color: "var(--cds-text-secondary)", fontSize: "0.6rem" }}>
            {node.kind === "array" ? "[…]" : "{…}"}
          </span>
        </button>
        {isOpen &&
          children.map((c) => (
            <TreeNode
              key={c.path}
              node={c}
              nodeId={nodeId}
              query={query}
              expanded={expanded}
              toggle={toggle}
              onInsert={onInsert}
              depth={depth + 1}
            />
          ))}
      </div>
    );
  }

  // Leaf field: bind the full dotted path.
  return (
    <button type="button" style={{ ...row, ...indented }} onClick={() => onInsert(`{{ step.${nodeId}.${node.path} }}`)}>
      {node.label}
    </button>
  );
}

function matches(node: BindNode, query: string): boolean {
  if (node.kind === "field") {
    return node.path.toLowerCase().includes(query) || node.label.toLowerCase().includes(query);
  }
  if ((node.children ?? []).some((c) => matches(c, query))) return true;
  return node.label.toLowerCase().includes(query);
}
