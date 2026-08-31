import { useState } from "react";
import { TextInput } from "@carbon/react";

// Cron expression input with auto-spacing: typing the five fields
// (minute hour day month weekday) inserts a single space between them
// automatically, so "star-slash-2 star star star star" becomes a spaced cron.
//
// Heuristics:
//  - collapse multiple spaces into one (max 5 fields)
//  - auto-insert a space after a completed field token (star, step or range
//    forms like "star-slash-2", "5-10", "5/15") when the next character starts a new field
//  - plain numbers are NOT auto-spaced (typing 12 stays 12, not 1 2)
const MAX_FIELDS = 5;

// A field token that is "complete": star/range/step forms. Plain integers are
// deliberately excluded so multi-digit numbers (12, 30, 45...) type normally.
const COMPLETE_FIELD = /^(\*|\*\/\d+|\*\/\d+-\d+|\d+-\d+(\/\d+)?|\d+\/\d+)(,\d+)*$/;

// Characters that continue the current field vs. start a new one.
const CONTINUES_FIELD = /[-/,]/;

function autoSpaceCron(raw: string): string {
  let value = raw.replace(/\s+/g, " ");
  if (value.length < 2) return value.slice(0, MAX_FIELDS * 2 - 1);

  const parts = value.split(" ");
  const last = parts[parts.length - 1];
  const secondLast = parts[parts.length - 2] ?? "";

  // A completed field followed by the start of a new field -> insert a space.
  if (secondLast && COMPLETE_FIELD.test(secondLast) && !CONTINUES_FIELD.test(last)) {
    parts.splice(parts.length - 1, 0, "");
    value = parts.join(" ");
  }

  const fields = value.split(" ").filter(Boolean).slice(0, MAX_FIELDS);
  return fields.join(" ");
}

export function CronRenderer({
  prop,
  value,
  onChange,
}: {
  prop: { name: string; displayName: string; placeholder?: string; description?: string };
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const [focused, setFocused] = useState(false);
  const raw = (value as string) ?? "";

  const complete = raw.split(" ").filter(Boolean).length === MAX_FIELDS;

  return (
    <>
      <TextInput
        id={`cron-${prop.name}`}
        labelText={prop.displayName}
        placeholder="*/2 * * * *"
        value={raw}
        helperText={
          prop.description ??
          "Five fields: minute hour day month weekday - spaces are added automatically."
        }
        size="sm"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => onChange(autoSpaceCron((e.target as HTMLInputElement).value))}
      />
      {focused && !complete && (
        <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", marginTop: "0.25rem" }}>
          {raw.split(" ").filter(Boolean).length}/5 fields
        </p>
      )}
    </>
  );
}