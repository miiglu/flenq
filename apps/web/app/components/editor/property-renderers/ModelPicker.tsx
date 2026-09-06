import { useEffect, useRef, useState } from "react";
import { Checkmark, ChevronDown, ChevronUp, View, ViewOff } from "@carbon/icons-react";
import { Meta, OpenAI, Claude, Gemini, Mistral, DeepSeek, Qwen, Zhipu, Google, Replicate, Stability, Flux, ByteDance, Cloudflare, WorkersAI } from "@lobehub/icons";
import type { ResolvedOptions } from "./options";

/**
 * Model dropdown with the model/provider brand logo rendered next to the name
 * (@lobehub/icons). Used for the machine-learning model pickers (AI / Vision /
 * agent model + visionModel) so text-only and image models stay visually
 * distinguishable instead of being a wall of raw ids. Also used for provider
 * selection (aiProviders / imageGenProviders) so the recruiter shows brand
 * logos the same way.
 */

const BRAND_ICONS: Record<string, React.ComponentType<{ size?: number }>> = {
  meta: Meta,
  openai: OpenAI,
  claude: Claude,
  gemini: Gemini,
  mistral: Mistral,
  deepseek: DeepSeek,
  qwen: Qwen,
  zhipu: Zhipu,
  google: Google,
  replicate: Replicate,
  stability: Stability,
  flux: Flux,
  bytedance: ByteDance,
  cloudflare: Cloudflare,
  workersai: WorkersAI,
};

/** Map a model id or provider id to its brand key (null = no logo → neutral). */
export function modelBrandKey(value: string): string | null {
  const v = value.toLowerCase().trim();
  // Provider ids (used by the provider pickers).
  if (v === "workers-ai") return "workersai";
  if (v === "openai") return "openai";
  if (v === "claude") return "claude";
  if (v === "gemini") return "gemini";
  if (v === "replicate") return "replicate";
  // BYOK prefixed model ids (openai/…, claude/…, gemini/…).
  if (v.startsWith("openai/") || v.includes("gpt-image") || v.startsWith("gpt-")) return "openai";
  if (v.startsWith("claude/")) return "claude";
  if (v.startsWith("gemini/")) return "gemini";
  // Workers AI @cf/ models, by family (specific brands beat the cloud icon).
  if (v.startsWith("@cf/zai-org/") || v.startsWith("glm")) return "zhipu";
  if (v.startsWith("@cf/openai")) return "openai";
  if (v.includes("deepseek")) return "deepseek";
  if (v.includes("mistral")) return "mistral";
  if (v.includes("qwen")) return "qwen";
  if (v.includes("gemma") || v.startsWith("@cf/google")) return "google";
  if (v.includes("stability") || v.includes("sdxl")) return "stability";
  if (v.includes("bytedance")) return "bytedance";
  if (v.includes("flux") || v.startsWith("@cf/black-forest")) return "flux";
  if (v.includes("llama") || v.startsWith("@cf/meta") || v.startsWith("meta")) return "meta";
  return null;
}

function BrandMark({ value, size = 16 }: { value: string; size?: number }) {
  const key = modelBrandKey(value);
  if (!key) return null;
  const Icon = BRAND_ICONS[key];
  // Not every brand ships a `.Brand` variant — fall back to the base component.
  const Comp = (Icon as { Brand?: React.ComponentType<{ size?: number }> }).Brand ?? Icon;
  return <Comp size={size} />;
}

/** Neutral mark for non-model values (e.g. "Automatic"/"No vision"). */
function NeutralMark({ value, size = 15 }: { value: string; size?: number }) {
  const trimmed = (value ?? "").trim().toLowerCase();
  const Icon = trimmed === "none" ? ViewOff : View;
  return <Icon size={size} style={{ color: "var(--cds-text-secondary)" }} />;
}

export function ModelPicker({
  id,
  label,
  options,
  value,
  onChange,
}: {
  id: string;
  label: string;
  options: ResolvedOptions;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.value === value) ?? null;
  const shown = selected ? selected.name : typeof value === "string" && value ? value : options[0]?.name ?? label;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = () => setOpen((o) => !o);
  const pick = (o: ResolvedOptions[number]) => {
    onChange(o.value);
    setOpen(false);
  };
  const CurrentIcon =
    selected && modelBrandKey(selected.value) ? BrandMark : value && typeof value === "string" && modelBrandKey(value) ? BrandMark : NeutralMark;
  const currentValue = selected?.value ?? (typeof value === "string" ? value : "");

  return (
    <div ref={rootRef} style={{ position: "relative" }}>
      <button
        type="button"
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={toggle}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          width: "100%",
          padding: "0 0.75rem",
          height: 32,
          background: "var(--cds-field-01, #f4f4f4)",
          border: "1px solid var(--cds-border-strong-01, #8d8d8d)",
          borderRadius: 0,
          color: "var(--cds-text-primary)",
          font: "inherit",
          fontSize: "0.875rem",
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <CurrentIcon value={currentValue} />
        <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{shown}</span>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && (
        <div
          role="listbox"
          style={{
            position: "absolute",
            top: "calc(100% + 2px)",
            left: 0,
            right: 0,
            zIndex: 30,
            maxHeight: 264,
            overflowY: "auto",
            background: "var(--cds-layer-01)",
            border: "1px solid var(--cds-border-subtle-01)",
            boxShadow: "0 2px 8px rgba(0,0,0,0.18)",
          }}
        >
          {options.length === 0 && (
            <div style={{ padding: "0.5rem 0.75rem", color: "var(--cds-text-secondary)", fontSize: "0.75rem" }}>No options</div>
          )}
          {options.map((o) => {
            const isSel = o.value === value;
            return (
              <div
                key={o.value}
                role="option"
                aria-selected={isSel}
                onClick={() => pick(o)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "7px 12px",
                  cursor: "pointer",
                  fontSize: "0.875rem",
                  background: isSel ? "var(--cds-layer-selected-01, rgba(0,0,0,0.06))" : "transparent",
                  whiteSpace: "nowrap",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "var(--cds-layer-hover-01, rgba(0,0,0,0.08))")}
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = isSel ? "var(--cds-layer-selected-01, rgba(0,0,0,0.06))" : "transparent")
                }
              >
                {modelBrandKey(o.value) ? (
                  <BrandMark value={o.value} />
                ) : (
                  <NeutralMark value={o.value} />
                )}
                <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{o.name}</span>
                {isSel && <Checkmark size={12} style={{ color: "var(--cds-text-primary)" }} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}