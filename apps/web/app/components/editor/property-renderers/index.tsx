import { TextInput, NumberInput, Toggle, Dropdown, TextArea, InlineNotification, FormLabel } from "@carbon/react";
import type { Property } from "@flenq/shared";
import { DatetimeRenderer } from "./DatetimeRenderer";

export function PropertyRenderer({
  prop,
  value,
  onChange,
  nodeId,
}: {
  prop: Property;
  value: unknown;
  onChange: (v: unknown) => void;
  nodeId: string;
}) {
  const id = `${nodeId}-${prop.name}`;

  switch (prop.type) {
    case "string":
      return (
        <TextInput
          id={id}
          labelText={prop.displayName}
          placeholder={prop.placeholder}
          value={(value as string) ?? (prop.defaultValue as string) ?? ""}
          onChange={(e) => onChange((e.target as HTMLInputElement).value)}
          helperText={prop.description}
          size="sm"
        />
      );
    case "number":
      return (
        <NumberInput
          id={id}
          label={prop.displayName}
          value={(value as number) ?? (prop.defaultValue as number) ?? 0}
          min={prop.min}
          max={prop.max}
          step={prop.step ?? 1}
          onChange={(_e, { value: v }) => onChange(v)}
          helperText={prop.description}
          size="sm"
          hideSteppers={false}
        />
      );
    case "boolean":
      return (
        <Toggle
          id={id}
          labelText={prop.displayName}
          labelA="Off"
          labelB="On"
          toggled={Boolean(value ?? prop.defaultValue)}
          onToggle={(checked) => onChange(checked)}
        />
      );
    case "options": {
      const items = (prop.options ?? []).map((o) => ({ id: o.value, text: o.name }));
      const selected = items.find((i) => i.id === value) ?? null;
      return (
        <>
          <FormLabel>{prop.displayName}</FormLabel>
          {prop.description && <p className="cds--label-description">{prop.description}</p>}
          <Dropdown
            id={id}
            titleText=""
            label={prop.displayName}
            items={items}
            itemToString={(i) => (i ? i.text : "")}
            selectedItem={selected}
            onChange={({ selectedItem }) => onChange(selectedItem?.id)}
            size="sm"
          />
        </>
      );
    }
    case "code":
      return (
        <TextArea
          id={id}
          labelText={prop.displayName}
          placeholder={prop.type === "code" ? "{ ... }" : ""}
          value={(value as string) ?? (prop.defaultValue as string) ?? ""}
          onChange={(e) => onChange((e.target as HTMLTextAreaElement).value)}
          helperText={prop.description}
          rows={4}
        />
      );
    case "filter":
      return (
        <>
          <FormLabel>{prop.displayName}</FormLabel>
          <TextArea
            id={id}
            labelText=""
            placeholder='{"combinator":"and","conditions":[...]}'
            value={typeof value === "string" ? (value as string) : JSON.stringify(value ?? prop.defaultValue ?? "", null, 2)}
            onChange={(e) => {
              const raw = (e.target as HTMLTextAreaElement).value;
              try {
                onChange(JSON.parse(raw));
              } catch {
                onChange(raw);
              }
            }}
            helperText={prop.description ?? "Condition filter JSON"}
            rows={4}
          />
        </>
      );
    case "collection":
      return (
        <>
          <FormLabel>{prop.displayName}</FormLabel>
          <TextArea
            id={id}
            labelText=""
            placeholder="Collection JSON"
            value={typeof value === "string" ? (value as string) : JSON.stringify(value ?? "", null, 2)}
            onChange={(e) => onChange((e.target as HTMLTextAreaElement).value)}
            rows={3}
          />
        </>
      );
    case "notice":
      return <InlineNotification kind="info" title={prop.displayName} subtitle={prop.noticeText} hideCloseButton lowContrast />;
    case "datetime":
      return <DatetimeRenderer prop={prop} value={value} onChange={onChange} />;
    default:
      return (
        <TextInput
          id={id}
          labelText={prop.displayName}
          value={String(value ?? "")}
          onChange={(e) => onChange((e.target as HTMLInputElement).value)}
          size="sm"
        />
      );
  }
}
