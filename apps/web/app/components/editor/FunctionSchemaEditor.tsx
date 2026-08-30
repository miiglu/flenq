import { useEffect, useState } from "react";
import { Button, Dropdown, InlineNotification, Modal, Stack, TextArea, TextInput, IconButton } from "@carbon/react";
import { Add, TrashCan } from "@carbon/icons-react";
import { TYPE_OPTIONS, type FunctionInputsSchema, getDeclaredFields } from "@flenq/shared";

type Props = {
  open: boolean;
  schema: FunctionInputsSchema;
  onChange: (next: FunctionInputsSchema) => void;
  onSave: () => void;
  onClose: () => void;
};

const MODES: Array<{ id: FunctionInputsSchema["inputSource"]; text: string }> = [
  { id: "workflowInputs", text: "Define using fields below" },
  { id: "jsonExample", text: "Define using JSON example" },
  { id: "passthrough", text: "Accept all data" },
];

export function FunctionSchemaEditor({ open, schema, onChange, onSave, onClose }: Props) {
  const [local, setLocal] = useState<FunctionInputsSchema>(schema);

  useEffect(() => setLocal(schema), [schema, open]);

  const fields = local.inputSource === "workflowInputs" ? local.workflowInputs.values : [];

  const setFields = (values: Array<{ name: string; type: string }>) => {
    setLocal({ inputSource: "workflowInputs", workflowInputs: { values: values as never } });
  };

  return (
    <Modal
      open={open}
      onRequestClose={onClose}
      onRequestSubmit={() => {
        onChange(local);
        onSave();
      }}
      modalHeading="Function inputs"
      primaryButtonText="Save"
      secondaryButtonText="Cancel"
      size="sm"
    >
      <Stack gap={4}>
        <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>
          Declare what this function expects. The caller Function block will auto-populate these fields (industrial, n8n §6.1); without a schema it falls back to manual keys.
        </p>

        <Dropdown
          id="fn-input-source"
          titleText="Input data mode"
          label={MODES.find((m) => m.id === local.inputSource)?.text ?? "Choose mode"}
          items={MODES}
          itemToString={(i) => (i ? i.text : "")}
          selectedItem={MODES.find((m) => m.id === local.inputSource) ?? null}
          onChange={({ selectedItem }) => {
            if (!selectedItem) return;
            if (selectedItem.id === "workflowInputs") setLocal({ inputSource: "workflowInputs", workflowInputs: { values: fields as never } });
            else if (selectedItem.id === "jsonExample") setLocal({ inputSource: "jsonExample", jsonExample: '{\n  "aField": "a string",\n  "aNumber": 123\n}' });
            else setLocal({ inputSource: "passthrough" });
          }}
          size="sm"
        />

        {local.inputSource === "workflowInputs" && (
          <>
            <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
              Typed fields the caller must map. Inside the function read via <code>{"{{globals._input.name}}"}</code>.
            </p>
            <Stack gap={3}>
              {fields.length === 0 && <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>No fields yet — add one below.</p>}
              {fields.map((f, i) => (
                <div key={i} style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                  <TextInput
                    id={`fn-field-name-${i}`}
                    labelText=""
                    placeholder="field name"
                    value={f.name}
                    onChange={(e) => {
                      const nxt = [...fields];
                      nxt[i] = { ...nxt[i], name: (e.target as HTMLInputElement).value };
                      setFields(nxt);
                    }}
                    size="sm"
                  />
                  <Dropdown
                    id={`fn-field-type-${i}`}
                    titleText=""
                    label={f.type}
                    items={TYPE_OPTIONS.map((o) => ({ id: o.value, text: o.name }))}
                    itemToString={(it) => (it ? it.text : "")}
                    selectedItem={{ id: f.type, text: TYPE_OPTIONS.find((o) => o.value === f.type)?.name ?? f.type }}
                    onChange={({ selectedItem }) => {
                      if (!selectedItem) return;
                      const nxt = [...fields];
                      nxt[i] = { ...nxt[i], type: selectedItem.id };
                      setFields(nxt);
                    }}
                    size="sm"
                  />
                  <IconButton kind="ghost" label="Remove field" onClick={() => setFields(fields.filter((_, j) => j !== i))}>
                    <TrashCan />
                  </IconButton>
                </div>
              ))}
            </Stack>
            <Button kind="ghost" size="sm" renderIcon={Add} onClick={() => setFields([...fields, { name: "", type: "string" } as never])}>
              Add field
            </Button>
          </>
        )}

        {local.inputSource === "jsonExample" && (
          <>
            <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
              Provide an example object; types are inferred. Use <code>null</code> for any type.
            </p>
            <TextArea
              id="fn-json-example"
              labelText="JSON Example"
              value={(local as { jsonExample: string }).jsonExample}
              onChange={(e) => setLocal({ inputSource: "jsonExample", jsonExample: (e.target as HTMLTextAreaElement).value })}
              rows={6}
            />
            {(() => {
              try {
                JSON.parse((local as { jsonExample: string }).jsonExample);
                return null;
              } catch (e) {
                return <InlineNotification kind="error" title="Invalid JSON" subtitle={(e as Error).message} hideCloseButton lowContrast />;
              }
            })()}
            {getDeclaredFields(local).length > 0 && (
              <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
                Inferred: {getDeclaredFields(local).map((f) => `${f.name}:${f.type}`).join(", ")}
              </p>
            )}
          </>
        )}

        {local.inputSource === "passthrough" && (
          <InlineNotification kind="info" title="Accept all data" subtitle="Whatever flows into the Function block is passed through automatically. No fields to map — add a schema for auto-populated, selective inputs." hideCloseButton lowContrast />
        )}
      </Stack>
    </Modal>
  );
}
