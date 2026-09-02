import { useState, useRef, useEffect } from "react";
import { Button, Tag } from "@carbon/react";
import { MagicWand } from "@carbon/icons-react";
import { TEMPLATES, type Template } from "./templates";

type Props = {
  disabled?: boolean;
  isFlowDirty: boolean;
  onSelect: (template: Template) => void;
};

export function FlowTemplates({ disabled, isFlowDirty, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const handleSelect = (t: Template) => {
    setOpen(false);
    onSelect(t);
  };

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <Button
        kind="ghost"
        size="sm"
        renderIcon={MagicWand}
        iconDescription="Templates"
        tooltipPosition="bottom"
        hasIconOnly={false}
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
      >
        Templates ▾
      </Button>
      {open && (
        <div
          style={{
            position: "absolute",
            top: "100%",
            right: 0,
            marginTop: 4,
            background: "var(--cds-layer-01, #fff)",
            border: "1px solid var(--cds-ui-03, #e0e0e0)",
            borderRadius: 6,
            boxShadow: "0 4px 12px rgba(0,0,0,.15)",
            width: 360,
            maxHeight: 420,
            overflowY: "auto",
            zIndex: 100,
            padding: "0.25rem 0",
          }}
        >
          {TEMPLATES.map((t) => (
            <button
              key={t.id}
              onClick={() => handleSelect(t)}
              style={{
                display: "block",
                width: "100%",
                textAlign: "left",
                padding: "0.75rem 1rem",
                cursor: "pointer",
                background: "transparent",
                border: "none",
                borderBottom: "1px solid var(--cds-ui-02, #f4f4f4)",
              }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.background = "var(--cds-layer-active, #e8e8e8)")
              }
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: 14 }}>{t.name}</strong>
                <Tag type="blue">{t.business}</Tag>
              </div>
              <p style={{ fontSize: 12, color: "var(--cds-text-secondary, #666)", margin: "4px 0 0" }}>
                {t.description}
              </p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
