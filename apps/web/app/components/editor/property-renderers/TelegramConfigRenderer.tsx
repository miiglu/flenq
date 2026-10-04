import { useState } from "react";
import { Button, InlineNotification, NumberInput, Stack, Tag, TextArea, TextInput, Toggle } from "@carbon/react";
import type { Property } from "@flenq/shared";

type CfgProperty = Extract<Property, { type: "code" }>;
type Obj = Record<string, unknown>;

/** Telegram Out Tier 2 config props rendered as forms instead of raw JSON. */
export const TELEGRAM_CONFIG_PROPS = new Set(["pollConfig", "contactConfig", "locationConfig", "venueConfig"]);

function parseObj(value: unknown): Obj {
  let raw = value;
  if (typeof raw === "string" && raw.trim()) {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = null;
    }
  }
  return raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Obj) } : {};
}

/** Drop empty/invalid values so cleared fields actually leave the config,
 *  while keys the form never shows (vcard, heading, …) keep surviving. */
function clean(o: Obj): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === "" || v === undefined || v === null) continue;
    if (typeof v === "number" && !Number.isFinite(v)) continue;
    out[k] = v;
  }
  return out;
}

/**
 * Controlled form editor for the telegram_output *Config props. Same contract
 * as the working `case "boolean"` toggle: state derives from the `value` prop
 * on every render, and every change goes straight to `onChange` — no local
 * copy of the config that can diverge from the graph.
 */
export function TelegramConfigRenderer({
  prop,
  value,
  onChange,
  nodeId,
}: {
  prop: CfgProperty;
  value: unknown;
  onChange: (v: unknown) => void;
  nodeId?: string;
}) {
  const obj = parseObj(value);
  const [jsonMode, setJsonMode] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);

  // One path for every field: commit to the graph, exactly like other toggles.
  const commit = (next: Obj) => {
    setDraft(null);
    onChange(clean(next));
  };
  const patch = (p: Obj) => commit({ ...obj, ...p });
  const base = nodeId ? `${nodeId}-${prop.name}` : prop.name;

  if (jsonMode) {
    const active = draft ?? JSON.stringify(obj, null, 2);
    let parseError: string | null = null;
    try {
      if (active.trim()) JSON.parse(active);
    } catch (e) {
      parseError = (e as Error).message;
    }
    return (
      <div style={{ width: "100%" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "0 0 0.25rem" }}>
          <Tag type="teal" size="sm">{prop.displayName}</Tag>
          <Button kind="ghost" size="sm" onClick={() => setJsonMode(false)}>
            Back to form
          </Button>
        </div>
        <TextArea
          labelText=""
          value={active}
          onChange={(e) => {
            const raw = (e.target as HTMLTextAreaElement).value;
            try {
              const parsed = raw.trim() ? JSON.parse(raw) : {};
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) commit(parsed as Obj);
              else setDraft(raw);
            } catch {
              setDraft(raw);
            }
          }}
          rows={6}
          style={{ fontFamily: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace' } as never}
        />
        {parseError ? (
          <InlineNotification kind="warning" lowContrast hideCloseButton title="Invalid JSON" subtitle={parseError} style={{ width: "100%", marginTop: "0.25rem" }} />
        ) : (
          <span className="cds--label-description" style={{ marginTop: "0.25rem" }}>
            Fields the form does not show (vcard, heading, foursquareId, …) survive edit.
          </span>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", width: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>{prop.displayName}</p>
        <Button kind="ghost" size="sm" onClick={() => setJsonMode(true)}>
          Edit JSON
        </Button>
      </div>

      <Stack gap={4}>
        {prop.name === "pollConfig" && <PollFields obj={obj} patch={patch} base={base} />}
        {prop.name === "contactConfig" && <ContactFields obj={obj} patch={patch} base={base} />}
        {prop.name === "locationConfig" && <LocationFields obj={obj} patch={patch} base={base} />}
        {prop.name === "venueConfig" && <VenueFields obj={obj} patch={patch} base={base} />}
      </Stack>

      {prop.description && <span className="cds--label-description">{prop.description}</span>}
    </div>
  );
}

function TextField({
  id,
  label,
  placeholder,
  value,
  onChange,
}: {
  id: string;
  label: string;
  placeholder?: string;
  value: unknown;
  onChange: (v: string) => void;
}) {
  return (
    <TextInput
      id={id}
      labelText={label}
      placeholder={placeholder}
      value={(value as string) ?? ""}
      onChange={(e) => onChange((e.target as HTMLInputElement).value)}
      size="sm"
    />
  );
}

function NumField({
  id,
  label,
  helper,
  value,
  step = 1,
  min,
  onChange,
}: {
  id: string;
  label: string;
  helper?: string;
  value: unknown;
  step?: number;
  min?: number;
  onChange: (v: number | "") => void;
}) {
  return (
    <NumberInput
      id={id}
      label={label}
      value={(value as number) ?? ""}
      step={step}
      min={min}
      onChange={(_e, { value: v }) => onChange(v === "" || v === null ? "" : Number(v))}
      helperText={helper}
      size="sm"
      hideSteppers
    />
  );
}

/** Same shape as the working catalog toggle: bare Toggle, value from props,
 *  onToggle writes straight through. */
function FormToggle({ id, label, on, onToggle }: { id: string; label: string; on: boolean; onToggle: (v: boolean) => void }) {
  return <Toggle id={id} labelText={label} labelA="Off" labelB="On" toggled={on} onToggle={(checked) => onToggle(checked)} />;
}

function PollFields({ obj, patch, base }: { obj: Obj; patch: (p: Obj) => void; base: string }) {
  const options = Array.isArray(obj.options) ? obj.options.map((o) => String(o ?? "")) : [];
  return (
    <>
      <TextField
        id={`${base}-question`}
        label="Question"
        placeholder="Team lunch?"
        value={obj.question}
        onChange={(v) => patch({ question: v })}
      />
      <div>
        <p className="cds--label" style={{ fontSize: "0.75rem", fontWeight: 600, margin: "0 0 0.35rem" }}>
          Options (2 to 10)
        </p>
        <Stack gap={2}>
          {options.map((opt, i) => (
            <div key={i} style={{ display: "flex", gap: "0.35rem", alignItems: "center" }}>
              <TextInput
                id={`${base}-opt${i}`}
                labelText=""
                placeholder={`Option ${i + 1}`}
                value={opt}
                onChange={(e) => {
                  const next = [...options];
                  next[i] = (e.target as HTMLInputElement).value;
                  patch({ options: next });
                }}
                size="sm"
                style={{ flex: 1 }}
              />
              <Button
                kind="ghost"
                size="sm"
                onClick={() => patch({ options: options.filter((_, j) => j !== i) })}
              >
                Remove
              </Button>
            </div>
          ))}
        </Stack>
        <Button kind="ghost" size="sm" onClick={() => patch({ options: [...options, ""] })} style={{ marginTop: "0.25rem" }}>
          + Add option
        </Button>
      </div>
      <FormToggle id={`${base}-anon`} label="Anonymous" on={Boolean(obj.isAnonymous)} onToggle={(v) => patch({ isAnonymous: v })} />
      <FormToggle id={`${base}-multi`} label="Multiple answers" on={Boolean(obj.allowsMultipleAnswers)} onToggle={(v) => patch({ allowsMultipleAnswers: v })} />
      <FormToggle id={`${base}-quiz`} label="Quiz" on={Boolean(obj.isQuiz)} onToggle={(v) => patch({ isQuiz: v })} />
      <NumField
        id={`${base}-open`}
        label="Open for (seconds)"
        helper="0 or empty keeps the poll open forever (5 to 86400 when set)."
        value={obj.openPeriod}
        min={0}
        onChange={(v) => patch({ openPeriod: v })}
      />
      {options.filter((o) => o.trim()).length < 2 && (
        <InlineNotification
          kind="info"
          lowContrast
          hideCloseButton
          title="A poll needs at least two options"
          subtitle="Add option text above before sending."
          style={{ width: "100%" }}
        />
      )}
    </>
  );
}

function ContactFields({ obj, patch, base }: { obj: Obj; patch: (p: Obj) => void; base: string }) {
  return (
    <>
      <TextField id={`${base}-phone`} label="Phone number" placeholder="+15551234567" value={obj.phoneNumber} onChange={(v) => patch({ phoneNumber: v })} />
      <TextField id={`${base}-first`} label="First name" placeholder="Ada" value={obj.firstName} onChange={(v) => patch({ firstName: v })} />
      <TextField id={`${base}-last`} label="Last name (optional)" placeholder="Lovelace" value={obj.lastName} onChange={(v) => patch({ lastName: v })} />
    </>
  );
}

function LocationFields({ obj, patch, base }: { obj: Obj; patch: (p: Obj) => void; base: string }) {
  return (
    <>
      <NumField id={`${base}-lat`} label="Latitude" value={obj.latitude} step={0.0001} onChange={(v) => patch({ latitude: v })} />
      <NumField id={`${base}-lng`} label="Longitude" value={obj.longitude} step={0.0001} onChange={(v) => patch({ longitude: v })} />
      <NumField
        id={`${base}-live`}
        label="Live for (seconds)"
        helper="0 or empty sends a static point (60 to 86400 when set)."
        value={obj.livePeriod}
        min={0}
        onChange={(v) => patch({ livePeriod: v })}
      />
    </>
  );
}

function VenueFields({ obj, patch, base }: { obj: Obj; patch: (p: Obj) => void; base: string }) {
  return (
    <>
      <NumField id={`${base}-lat`} label="Latitude" value={obj.latitude} step={0.0001} onChange={(v) => patch({ latitude: v })} />
      <NumField id={`${base}-lng`} label="Longitude" value={obj.longitude} step={0.0001} onChange={(v) => patch({ longitude: v })} />
      <TextField id={`${base}-title`} label="Title" placeholder="Buckingham Palace" value={obj.title} onChange={(v) => patch({ title: v })} />
      <TextField id={`${base}-address`} label="Address" placeholder="Westminster, London" value={obj.address} onChange={(v) => patch({ address: v })} />
    </>
  );
}
