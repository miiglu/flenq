import { MultiSelect, FormLabel } from "@carbon/react";
import type { Property } from "@flenq/shared";

/** Block types the agent can invoke as tools (standalone executors). */
const TOOL_BLOCKS = [
  { value: "http_request", label: "HTTP Request" },
  { value: "browser", label: "Browser" },
  { value: "data_store", label: "Data Store" },
  { value: "media", label: "Media" },
  { value: "web_search", label: "Web Search" },
];

export function ToolsRenderer({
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
  const selected = Array.isArray(value) ? value.map(String) : [];

  return (
    <>
      <FormLabel>{prop.displayName}</FormLabel>
      {prop.description && <p className="cds--label-description">{prop.description}</p>}
      <MultiSelect
        id={id}
        titleText=""
        label="Select tools the agent may call"
        items={TOOL_BLOCKS}
        itemToString={(i) => (i ? i.label : "")}
        selectedItems={TOOL_BLOCKS.filter((b) => selected.includes(b.value))}
        onChange={({ selectedItems }) => onChange(selectedItems.map((i) => i.value))}
        size="sm"
      />
    </>
  );
}
