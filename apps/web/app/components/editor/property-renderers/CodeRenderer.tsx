import { useMemo, useRef, useState } from "react";
import { TextArea, Tag, InlineNotification } from "@carbon/react";
import type { Property } from "@flenq/shared";
import { BindingPicker } from "./BindingPicker";
import type { BindSource } from "./bindings";

type CodeProperty = Extract<Property, { type: "code" }>;

const BINDABLE_RE = /\{\{\s*[^}]*?\s*\}\}/g;

export function CodeRenderer({
  prop,
  value,
  onChange,
  nodeId,
  bindSources,
}: {
  prop: CodeProperty;
  value: unknown;
  onChange: (v: unknown) => void;
  nodeId: string;
  bindSources?: BindSource[];
}) {
  const id = `${nodeId}-${prop.name}`;
  const language = prop.language ?? "js";
  const text = typeof value === "string" ? value : value == null ? "" : JSON.stringify(value, null, 2);

  const [draft, setDraft] = useState<string | null>(null);
  const active = draft ?? text;

  const bindCount = useMemo(() => {
    const m = active.match(BINDABLE_RE);
    return m ? [...new Set(m)].length : 0;
  }, [active]);

  const parseError = useMemo(() => {
    if (language !== "json") return null;
    const trimmed = active.trim();
    if (trimmed === "") return null;
    try {
      JSON.parse(trimmed);
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }, [active, language]);

  function commit(raw: string) {
    if (language === "json") {
      try {
        onChange(JSON.parse(raw));
        setDraft(null);
        return;
      } catch {
        // keep draft until valid JSON
        setDraft(raw);
        return;
      }
    }
    // js prompt / plain text: store raw (supports {{ }} bindings inline)
    onChange(raw);
    setDraft(null);
  }

  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const lastSel = useRef<[number, number] | null>(null);

  function insertAtCursor(snippet: string) {
    const [s, e] = lastSel.current ?? [active.length, active.length];
    commit(active.slice(0, s) + snippet + active.slice(e));
  }

  const isDynamic = language !== "json";

  return (
    <div style={{ width: "100%" }}>
      <Tag type="teal" size="sm" style={{ marginBottom: "0.35rem" }} disabled={false}>
        {language === "json" ? "JSON" : "Dynamic"}
      </Tag>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "0 0 0.25rem" }}>
        <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>{prop.displayName}</p>
        {isDynamic && bindSources && bindSources.length > 0 && (
          <BindingPicker sources={bindSources} onInsert={insertAtCursor} />
        )}
      </div>
      <TextArea
        id={id}
        ref={taRef}
        labelText=""
        placeholder={
          prop.placeholder
            ?? (language === "json"
              ? '{ "key": "value" }'
              : "Describe the task for the AI…")
        }
        value={active}
        onChange={(e) => commit((e.target as HTMLTextAreaElement).value)}
        onSelect={() => {
          const el = taRef.current;
          if (el) lastSel.current = [el.selectionStart ?? 0, el.selectionEnd ?? 0];
        }}
        helperText=""
        rows={4}
        style={
          {
            fontFamily: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
          } as never
        }
      />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "0.25rem", minHeight: "1rem" }}>
          {language === "json" ? (
            parseError ? (
              <InlineNotification kind="warning" lowContrast hideCloseButton title="Invalid JSON" subtitle={parseError} style={{ width: "100%" }} />
            ) : active.trim() !== "" ? (
              <span className="cds--label-description">Valid JSON</span>
            ) : null
          ) : (
          <span className="cds--label-description">
            {prop.description
              ?? (bindCount > 0
                ? `${bindCount} value${bindCount > 1 ? "s" : ""} from earlier blocks inserted`
                : "Describe the task. You can pull in a value from an earlier block.")}
          </span>
        )}
      </div>
    </div>
  );
}
