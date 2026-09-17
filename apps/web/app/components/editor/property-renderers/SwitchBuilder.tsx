import { useMemo } from "react";
import { Button, FormLabel, Stack, Tag, TextInput, InlineNotification } from "@carbon/react";
import { Add, Close, ArrowRight } from "@carbon/icons-react";
import type { Property } from "@flenq/shared";
import type { SwitchSchema, SwitchCase } from "@flenq/shared";
import { ConditionBuilder } from "./ConditionBuilder";
import type { BindSource } from "./bindings";

type SwitchProperty = Extract<Property, { type: "switch" }>;

function hydrate(value: unknown): SwitchSchema {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const raw = value as Partial<SwitchSchema>;
    return {
      cases: Array.isArray(raw.cases) ? (raw.cases as SwitchCase[]) : [],
      default: raw.default ?? "default",
    };
  }
  return { cases: [], default: "default" };
}

function defaultCase(): SwitchCase {
  return {
    name: `case_${Date.now()}`,
    condition: { combinator: "and", conditions: [], options: {} },
  };
}

export function SwitchBuilder({
  prop,
  value,
  onChange,
  nodeId,
  bindSources,
}: {
  prop: SwitchProperty;
  value: unknown;
  onChange: (v: unknown) => void;
  nodeId: string;
  bindSources?: BindSource[];
}) {
  const id = `${nodeId}-${prop.name}`;
  const schema = useMemo(() => hydrate(value), [value]);

  function commit(next: SwitchSchema) {
    onChange(next);
  }
  function setName(idx: number, name: string) {
    commit({ ...schema, cases: schema.cases.map((c, i) => (i === idx ? { ...c, name } : c)) });
  }
  function setCondition(idx: number, condition: SwitchCase["condition"]) {
    commit({ ...schema, cases: schema.cases.map((c, i) => (i === idx ? { ...c, condition } : c)) });
  }
  function removeCase(idx: number) {
    commit({ ...schema, cases: schema.cases.filter((_, i) => i !== idx) });
  }
  function addCase() {
    commit({ ...schema, cases: [...schema.cases, defaultCase()] });
  }

  return (
    <Stack gap={4}>
      <div>
        <FormLabel>{prop.displayName}</FormLabel>
        {prop.description && <p className="cds--label-description">{prop.description}</p>}
      </div>

      <div style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>
        Each case is a set of rules (same as the If block). The first case whose rules pass wins; otherwise the
        item goes to the <Tag type="gray" size="sm" style={{ margin: 0 }}>Default</Tag> output.
      </div>

      <Stack gap={4}>
        {schema.cases.length === 0 && (
          <p style={{ fontSize: "0.8rem", color: "var(--cds-text-secondary)" }}>
            No cases yet. Add one, give it a name (e.g. <code>approved</code>), and set its rules.
          </p>
        )}
        {schema.cases.map((c, idx) => (
          <Stack key={`${c.name}-${idx}`} gap={2} style={{ border: "1px solid var(--cds-border-subtle-01)", padding: "0.5rem", borderRadius: "4px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
              <Tag type="teal" size="sm" style={{ margin: 0 }}>Case {idx + 1}</Tag>
              <TextInput
                id={`${id}-case-${idx}-name`}
                labelText=""
                placeholder="case name (output handle)"
                size="sm"
                value={c.name}
                onChange={(e) => setName(idx, (e.target as HTMLInputElement).value)}
                style={{ flex: 1 }}
              />
              <ArrowRight size={16} style={{ color: "var(--cds-interactive)" }} />
              <Button kind="ghost" size="sm" hasIconOnly renderIcon={Close} iconDescription="Remove case" onClick={() => removeCase(idx)} />
            </div>
            <div style={{ paddingLeft: "0.25rem" }}>
              <ConditionBuilder
                prop={{ type: "filter", name: `${prop.name}.${idx}`, displayName: "Rules" }}
                value={c.condition}
                onChange={(v) => setCondition(idx, v as SwitchCase["condition"])}
                nodeId={`${nodeId}-case-${idx}`}
                bindSources={bindSources}
              />
            </div>
          </Stack>
        ))}
      </Stack>

      <Button size="sm" kind="ghost" renderIcon={Add} onClick={addCase}>
        Add case
      </Button>

      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
        <span style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>Default output name</span>
        <TextInput
          id={`${id}-default`}
          labelText=""
          size="sm"
          value={schema.default}
          onChange={(e) => commit({ ...schema, default: (e.target as HTMLInputElement).value || "default" })}
          style={{ flex: 1 }}
        />
      </div>

      <InlineNotification kind="info" lowContrast hideCloseButton title="Routing" subtitle="Outputs: one handle per case name + a Default handle. Wire each to a different next block." />
    </Stack>
  );
}
