import { useMemo, Fragment } from "react";
import {
  Button,
  Dropdown,
  FormLabel,
  TextInput,
  Toggle,
  Stack,
  Tag,
} from "@carbon/react";
import { Add, Close } from "@carbon/icons-react";
import type { Property } from "@flenq/shared";
import type {
  Condition,
  ConditionSchema,
  FilterOperatorType,
  Operator,
} from "@flenq/shared";
import { OPERATORS_BY_TYPE } from "@flenq/shared";


type FilterProperty = Extract<Property, { type: "filter" }>;

const TYPE_LABELS: Record<FilterOperatorType, string> = {
  string: "Text",
  number: "Number",
  boolean: "Boolean",
  array: "List",
  object: "Object",
  dateTime: "Date / time",
  any: "Any",
};

function defaultCondition(type: FilterOperatorType = "string"): Condition {
  return {
    id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    leftValue: "",
    operator: { type, operation: "equals" as Operator },
    rightValue: "",
  };
}

function hydrate(value: unknown): ConditionSchema {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const raw = value as Partial<ConditionSchema>;
    return {
      combinator: raw.combinator ?? "and",
      conditions: Array.isArray(raw.conditions) ? (raw.conditions as Condition[]) : [],
      options: {
        ...(raw.options ?? {}),
        caseSensitive: raw.options?.caseSensitive ?? true,
        typeValidation: raw.options?.typeValidation ?? "strict",
        version: raw.options?.version ?? 1,
      },
    };
  }
  return { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [] };
}

function needsRightValue(operation: string, type: FilterOperatorType) {
  if (["empty", "notEmpty", "true", "false"].includes(operation)) return false;
  return true;
}

import { BindingPicker } from "./BindingPicker";
import type { BindSource } from "./bindings";

export function ConditionBuilder({
  prop,
  value,
  onChange,
  nodeId,
  bindSources,
}: {
  prop: FilterProperty;
  value: unknown;
  onChange: (v: unknown) => void;
  nodeId: string;
  bindSources?: BindSource[];
}) {
  const schema = useMemo(() => hydrate(value), [value]);
  const id = `${nodeId}-${prop.name}`;

  function commit(next: ConditionSchema) {
    onChange(next);
  }

  function updateCondition(idx: number, patch: Partial<Condition>) {
    const next = { ...schema, conditions: schema.conditions.map((c, i) => (i === idx ? { ...c, ...patch } : c)) };
    commit(next);
  }

  function removeCondition(idx: number) {
    commit({ ...schema, conditions: schema.conditions.filter((_, i) => i !== idx) });
  }

  function addCondition() {
    const type: FilterOperatorType = schema.conditions[0]?.operator?.type ?? "string";
    commit({ ...schema, conditions: [...schema.conditions, defaultCondition(type)] });
  }

  function setCombinator(combinator: "and" | "or") {
    commit({ ...schema, combinator });
  }

  function changeConditionType(idx: number, type: FilterOperatorType) {
    const firstOp = (OPERATORS_BY_TYPE[type]?.[0] ?? "equals") as Operator;
    updateCondition(idx, { operator: { type, operation: firstOp }, rightValue: type === "boolean" ? true : "" });
  }

  return (
    <Stack gap={4}>
      <div>
        <FormLabel>{prop.displayName}</FormLabel>
        {prop.description && <p className="cds--label-description">{prop.description}</p>}
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>
          {schema.combinator === "and"
            ? "Send to “Match” when ALL rules pass"
            : "Send to “Match” when ANY rule passes"}
        </span>
        <div style={{ display: "flex", gap: "0.25rem" }}>
          <Button
            size="sm"
            kind={schema.combinator === "and" ? "tertiary" : "ghost"}
            onClick={() => setCombinator("and")}
          >
            AND
          </Button>
          <Button
            size="sm"
            kind={schema.combinator === "or" ? "tertiary" : "ghost"}
            onClick={() => setCombinator("or")}
          >
            OR
          </Button>
        </div>
      </div>

      <Stack gap={4}>
        {schema.conditions.length === 0 && (
          <p style={{ fontSize: "0.8rem", color: "var(--cds-text-secondary)" }}>
            No rules yet. Add the first rule below. Pick a previous block's output to compare —
            e.g. choose <strong>Webhook → body</strong> then set the rule.
          </p>
        )}

         {schema.conditions.map((cond, idx) => {
          const type: FilterOperatorType = cond.operator?.type ?? "string";
          const ops = OPERATORS_BY_TYPE[type];
          const showRight = needsRightValue(cond.operator?.operation ?? "", type);
          return (
            <Fragment key={cond.id ?? idx}>
              {idx > 0 && (
                <div style={{ display: "flex", justifyContent: "center" }}>
                  <span
                    style={{
                      fontSize: "0.7rem",
                      fontWeight: 600,
                      padding: "0.1rem 0.6rem",
                      borderRadius: "999px",
                      background: "var(--cds-layer-accent-01)",
                      color: "var(--cds-text-on-color)",
                    }}
                  >
                    {schema.combinator === "and" ? "AND" : "OR"}
                  </span>
                </div>
              )}
              <Stack gap={2} style={{ border: "1px solid var(--cds-border-subtle-01)", padding: "0.5rem", borderRadius: "4px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <Tag type={idx === 0 ? "teal" : "blue"} size="sm" style={{ margin: 0 }}>
                  #{idx + 1}
                </Tag>
                <Button
                  kind="ghost"
                  size="sm"
                  hasIconOnly
                  renderIcon={Close}
                  iconDescription="Remove condition"
                  onClick={() => removeCondition(idx)}
                />
              </div>

              <Dropdown
                id={`${id}-${idx}-type`}
                titleText=""
                label="Value type"
                items={(["string", "number", "boolean", "dateTime", "array", "object", "any"] as FilterOperatorType[]).map((t) => ({
                  id: t,
                  text: TYPE_LABELS[t],
                }))}
                itemToString={(i) => (i ? i.text : "")}
                selectedItem={{ id: type, text: TYPE_LABELS[type] }}
                onChange={({ selectedItem }) => changeConditionType(idx, selectedItem?.id as FilterOperatorType)}
                size="sm"
              />

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <FormLabel style={{ margin: 0 }}>Value to check</FormLabel>
                {bindSources && bindSources.length > 0 && (
                  <BindingPicker sources={bindSources} onInsert={(snippet) => updateCondition(idx, { leftValue: snippet })} />
                )}
              </div>
              <TextInput
                id={`${id}-${idx}-left`}
                labelText=""
                placeholder="e.g. {{ step.n_nk7tjyd.status }}"
                size="sm"
                value={String(cond.leftValue ?? "")}
                onChange={(e) => updateCondition(idx, { leftValue: (e.target as HTMLInputElement).value })}
              />

              <Dropdown
                id={`${id}-${idx}-op`}
                titleText=""
                label="Operator"
                items={ops.map((o) => ({ id: o, text: o }))}
                itemToString={(i) => (i ? i.text : "")}
                selectedItem={{ id: cond.operator?.operation ?? ops[0], text: cond.operator?.operation ?? ops[0] }}
                onChange={({ selectedItem }) =>
                  updateCondition(idx, { operator: { type, operation: selectedItem?.id as Operator } })
                }
                size="sm"
              />

              {showRight && (
                <TextInput
                  id={`${id}-${idx}-right`}
                  labelText={type === "number" ? "Value" : "Compared to"}
                  placeholder={type === "number" ? "0" : "another value"}
                  size="sm"
                  value={type === "boolean" ? String(cond.rightValue) : String(cond.rightValue ?? "")}
                  onChange={(e) => {
                    let v: unknown = (e.target as HTMLInputElement).value;
                    if (type === "number") v = Number(v);
                    else if (type === "boolean") v = (e.target as HTMLInputElement).value === "true";
                    updateCondition(idx, { rightValue: v });
                  }}
                />
              )}
              </Stack>
            </Fragment>
          );
        })}
      </Stack>

      <Button size="sm" kind="ghost" renderIcon={Add} onClick={addCondition}>
        Add condition
      </Button>

      <div style={{ display: "flex", gap: "0.5rem", paddingTop: "0.5rem", borderTop: "1px dashed var(--cds-border-subtle-01)" }}>
        <div style={{ flex: 1, fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>
          <strong style={{ color: "var(--cds-text-primary)" }}>No rule matches?</strong> → the item takes the{" "}
          <Tag type="gray" size="sm" style={{ margin: 0 }}>Else</Tag> output. Wire the <em>false</em> handle to what should run otherwise.
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: "0.25rem" }}>
        <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>Compare text exactly</span>
        <Toggle
          id={`${id}-case`}
          labelText=""
          labelA="Off"
          labelB="On"
          toggled={schema.options?.caseSensitive ?? true}
          onToggle={(checked) => commit({ ...schema, options: { ...schema.options, caseSensitive: checked } })}
          size="sm"
        />
      </div>
    </Stack>
  );
}
