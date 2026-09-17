import { useMemo, useState } from "react";
import {
  Button,
  IconButton,
  InlineNotification,
  RadioButton,
  RadioButtonGroup,
  Select,
  Stack,
  Tag,
  TextInput,
  TextArea,
} from "@carbon/react";
import type { Property } from "@flenq/shared";

type KeyboardProperty = Extract<Property, { type: "code" }>;

type KeyboardButton = { text: string; callback_data?: string; url?: string };

type KeyboardValue = {
  inline: boolean;
  rows: KeyboardButton[][];
  mode: "markup" | "force" | "remove";
  options: { resize?: boolean; one_time?: boolean; selective?: boolean };
};

function parseValue(value: unknown): KeyboardValue {
  let raw = value;
  if (typeof raw === "string" && raw.trim()) {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = null;
    }
  }
  if (raw && typeof raw === "object") {
    const k = raw as KeyboardValue;
    return {
      inline: k.inline !== false,
      rows: Array.isArray(k.rows) ? k.rows.map((r) => (Array.isArray(r) ? r : [])) : [],
      mode: k.mode ?? "markup",
      options: k.options ?? {},
    };
  }
  return { inline: true, rows: [], mode: "markup", options: {} };
}

function emitValue(next: KeyboardValue): Record<string, unknown> {
  const out: Record<string, unknown> = { inline: next.inline, rows: next.rows };
  if (!next.inline) out.mode = next.mode ?? "markup";
  const opts = next.options;
  const hasOpts = Boolean(opts.resize || opts.one_time || opts.selective);
  if (hasOpts) out.options = opts;
  return out;
}

export function KeyboardBuilder({
  prop,
  value,
  onChange,
}: {
  prop: KeyboardProperty;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const initial = useMemo(() => parseValue(value), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [kb, setKb] = useState<KeyboardValue>(initial);
  const [jsonMode, setJsonMode] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);

  const text = useMemo(
    () => JSON.stringify(emitValue(kb), null, 2),
    [kb],
  );

  function update(next: KeyboardValue) {
    setKb(next);
    setDraft(null);
    onChange(emitValue(next));
  }

  function patch(p: Partial<KeyboardValue>) {
    update({ ...kb, ...p });
  }

  const emptyInline = kb.inline && kb.rows.length === 0;
  const replyEmptyTip = !kb.inline && kb.rows.length === 0;

  if (jsonMode) {
    const active = draft ?? text;
    const parseError = parsedError(active);
    return (
      <div style={{ width: "100%" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "0 0 0.25rem" }}>
          <Tag type="teal" size="sm">{prop.displayName}</Tag>
          <Button kind="ghost" size="sm" onClick={() => setJsonMode(false)}>
            Back to visual editor
          </Button>
        </div>
        <TextArea
          labelText=""
          value={active}
          onChange={(e) => {
            const raw = (e.target as HTMLTextAreaElement).value;
            try {
              update(parseValue(raw));
            } catch {
              setDraft(raw);
            }
          }}
          placeholder='{ "inline": true, "rows": [[{ "text": "Yes", "callback_data": "yes" }]] }'
          rows={6}
          style={{ fontFamily: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace' } as never}
        />
        {parseError ? (
          <InlineNotification kind="warning" lowContrast hideCloseButton title="Invalid JSON" subtitle={parseError} style={{ width: "100%", marginTop: "0.25rem" }} />
        ) : (
          <span className="cds--label-description" style={{ marginTop: "0.25rem" }}>
            Advanced fields (web_app, request_contact, …) survive edit — visual editor keeps what it can't display.
          </span>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", width: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>{prop.displayName}</p>
        <Button kind="ghost" size="sm" onClick={() => setJsonMode(true)}>
          Edit JSON
        </Button>
      </div>

      <RadioButtonGroup
        name={`${prop.name}-kind`}
        legendText=""
        valueSelected={kb.inline ? "inline" : "reply"}
        orientation="horizontal"
        onChange={(sel) => patch({ inline: sel === "inline" })}
      >
        <RadioButton id="kb-inline" labelText="Inline (taps open from the message)" value="inline" />
        <RadioButton id="kb-reply" labelText="Reply (buttons above the user's keyboard)" value="reply" />
      </RadioButtonGroup>

      {emptyInline && (
        <InlineNotification
          kind="info"
          lowContrast
          hideCloseButton
          title="Empty inline keyboard"
          subtitle="On an Edit message this clears the tapped message's buttons — the 'consumed once tapped' pattern used after a Confirm tap."
        />
      )}
      {replyEmptyTip && (
        <InlineNotification
          kind="warning"
          lowContrast
          hideCloseButton
          title="Reply keyboard needs at least one button"
          subtitle="Add a button row below."
        />
      )}

      <Stack gap={4}>
        {kb.rows.map((row, ri) => (
          <div key={ri} style={{ border: "1px solid var(--cds-border-subtle-01)", borderRadius: 4, padding: "0.4rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.25rem" }}>
              <span className="cds--label" style={{ fontSize: "0.65rem", fontWeight: 600 }}>
                Row {ri + 1}
              </span>
              <IconButton
                kind="ghost"
                size="sm"
                label="Remove row"
                onClick={() => {
                  const rows = [...kb.rows];
                  rows.splice(ri, 1);
                  patch({ rows });
                }}
              >
                ✕
              </IconButton>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
              {row.map((btn, bi) => (
                <div key={bi} style={{ display: "flex", gap: "0.25rem", alignItems: "center" }}>
                  <TextInput
                    id={`${prop.name}-r${ri}-b${bi}-text`}
                    labelText=""
                    placeholder="Button label"
                    value={btn.text ?? ""}
                    onChange={(e) => setButton(ri, bi, { text: (e.target as HTMLInputElement).value })}
                    size="sm"
                    style={{ flex: 1 }}
                  />
                  {kb.inline ? (
                    <>
                      <Select
                        id={`${prop.name}-r${ri}-b${bi}-kind`}
                        labelText=""
                        value={btn.url ? "url" : "data"}
                        onChange={(e) => {
                          const kind = (e.target as HTMLSelectElement).value;
                          const next: KeyboardButton = { text: btn.text };
                          if (kind === "url") next.url = btn.url ?? "";
                          else next.callback_data = btn.callback_data ?? "";
                          setButton(ri, bi, next);
                        }}
                        size="sm"
                        style={{ minWidth: "5.5rem" }}
                      >
                        <option value="data">callback</option>
                        <option value="url">url</option>
                      </Select>
                      <TextInput
                        id={`${prop.name}-r${ri}-b${bi}-data`}
                        labelText=""
                        placeholder={btn.url ? "https://…" : "button code, e.g. confirm_booking"}
                        value={(btn.url ?? btn.callback_data) ?? ""}
                        onChange={(e) => {
                          const v = (e.target as HTMLInputElement).value;
                          if (btn.url) setButton(ri, bi, { text: btn.text, url: v });
                          else setButton(ri, bi, { text: btn.text, callback_data: v });
                        }}
                        size="sm"
                        style={{ flex: 1 }}
                      />
                    </>
                  ) : (
                    <div style={{ flex: 1 }} />
                  )}
                  <IconButton
                    kind="ghost"
                    size="sm"
                    label="Remove button"
                    onClick={() => {
                      const next = [...kb.rows];
                      next[ri] = [...row];
                      next[ri].splice(bi, 1);
                      patch({ rows: next });
                    }}
                  >
                    ✕
                  </IconButton>
                </div>
              ))}
            </div>
            <div style={{ marginTop: "0.25rem" }}>
              <Button
                kind="ghost"
                size="sm"
                onClick={() => {
                  const next = [...kb.rows];
                  next[ri] = [...row, { text: "" }];
                  patch({ rows: next });
                }}
              >
                + Add button
              </Button>
            </div>
          </div>
        ))}
      </Stack>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <Button kind="ghost" size="sm" onClick={() => patch({ rows: [...kb.rows, [{ text: "" }]] })}>
          + Add row
        </Button>
        <span className="cds--label-description">
          Inline: ≤64 chars, cb ≤64 bytes · Reply: ≤128 chars · ≤100 buttons
        </span>
      </div>

      {!kb.inline && (
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <Select
            id={`${prop.name}-mode`}
            labelText="Reply mode"
            value={kb.mode}
            onChange={(e) => patch({ mode: (e.target as HTMLSelectElement).value as KeyboardValue["mode"] })}
            size="sm"
            style={{ flex: 1 }}
          >
            <option value="markup">Markup (always visible)</option>
            <option value="force">Force reply (reply-to prompt)</option>
            <option value="remove">Remove keyboard</option>
          </Select>
        </div>
      )}

      {prop.description && <span className="cds--label-description">{prop.description}</span>}
    </div>
  );

  function setButton(ri: number, bi: number, btn: KeyboardButton) {
    const next = [...kb.rows];
    next[ri] = [...next[ri]];
    next[ri][bi] = btn;
    patch({ rows: next });
  }
}

function parsedError(active: string): string | null {
  const trimmed = active.trim();
  if (trimmed === "") return null;
  try {
    JSON.parse(trimmed);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}