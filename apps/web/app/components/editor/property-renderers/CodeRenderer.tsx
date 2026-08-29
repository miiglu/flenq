import { useMemo, useState } from "react";
import { TextArea, Tag, InlineNotification } from "@carbon/react";
import type { Property } from "@flenq/shared";

type CodeProperty = Extract<Property, { type: "code" }>;

const BINDABLE_RE = /\{\{\s*[^}]*?\s*\}\}/g;

export function CodeRenderer({
  prop,
  value,
  onChange,
  nodeId,
}: {
  prop: CodeProperty;
  value: unknown;
  onChange: (v: unknown) => void;
  nodeId: string;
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
    try {
      JSON.parse(active);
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

  return (
    <div style={{ width: "100%" }}>
      <Tag type="teal" size="sm" style={{ marginBottom: "0.35rem" }} disabled={false}>
        {language === "json" ? "JSON" : "Dynamic"}
      </Tag>
      <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: "0 0 0.25rem" }}>{prop.displayName}</p>
      <TextArea
        id={id}
        labelText=""
        placeholder={
          language === "json"
            ? '{ "key": "value" }'
            : "Describe the task for the AI…"
        }
        value={active}
        onChange={(e) => commit((e.target as HTMLTextAreaElement).value)}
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
          ) : (
            <span className="cds--label-description">Valid JSON</span>
          )
        ) : (
          <span className="cds--label-description">
            {bindCount > 0
              ? `${bindCount} value${bindCount > 1 ? "s" : ""} from earlier blocks inserted`
              : "Describe the task. You can pull in a value from an earlier block."}
          </span>
        )}
      </div>
    </div>
  );
}
