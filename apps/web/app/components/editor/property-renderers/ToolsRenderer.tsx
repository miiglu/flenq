import { MultiSelect, FormLabel } from "@carbon/react";
import { toCallableTool, AGENT_TOOL_BLOCK_KEYS, type Property } from "@flenq/shared";
import { useFunctionsList } from "../hooks/useFunctions";

/** Block types the agent can invoke as tools (standalone executors). */
const TOOL_BLOCKS = [
  { value: "http_request", label: "HTTP Request" },
  { value: "browser", label: "Browser" },
  { value: "data_store", label: "Data Store" },
  { value: "media", label: "Media" },
  { value: "web_search", label: "Web Search" },
  { value: "vision", label: "Vision (image analysis)" },
  { value: "image_gen", label: "Image Generator" },
];

export function ToolsRenderer({
  prop,
  value,
  onChange,
  nodeId,
  functionsRefreshKey,
}: {
  prop: Property;
  value: unknown;
  onChange: (v: unknown) => void;
  nodeId: string;
  functionsRefreshKey?: number;
}) {
  const id = `${nodeId}-${prop.name}`;
  const callables = useFunctionsList("callable", functionsRefreshKey);

  // Selected items can be strings (built-in) or {name, subFlow} objects (callables)
  const selected: Array<string | { name: string; subFlow: string }> = Array.isArray(value) ? value : [];

  // All available tools: built-in + callables
  const allTools = [
    ...TOOL_BLOCKS,
    ...callables.map((fn) => ({ value: `fn:${fn.id}`, label: `${fn.name} (function)` })),
  ];

  // Map selected values to the items format
  const selectedItems = allTools.filter((t) => {
    if (typeof t.value === "string") {
      // Check if it's a built-in
      if (TOOL_BLOCKS.some((b) => b.value === t.value)) {
        return selected.includes(t.value);
      }
      // It's a callable reference
      const fnId = t.value.replace("fn:", "");
      return selected.some((s) => typeof s === "object" && s.subFlow === fnId);
    }
    return false;
  });

  return (
    <>
      <FormLabel>{prop.displayName}</FormLabel>
      {prop.description && <p className="cds--label-description">{prop.description}</p>}
      <MultiSelect
        id={id}
        titleText=""
        label="Select tools the agent may call"
        items={allTools}
        itemToString={(i) => (i ? i.label : "")}
        selectedItems={selectedItems}
        onChange={({ selectedItems }) => {
          const chosen = selectedItems ?? [];
          const taken = new Set<string>([...AGENT_TOOL_BLOCK_KEYS]);
          const result = chosen.map((i) => {
            const builtin = TOOL_BLOCKS.find((b) => b.value === i.value);
            if (builtin) return builtin.value;
            // Callable: embed the slug tool key + the function's declared inputs
            // (name/type/description) so the agent passes well-formed args.
            const fnId = i.value.replace("fn:", "");
            const fn = callables.find((f) => f.id === fnId);
            if (!fn) return { name: fnId, subFlow: fnId, label: fnId, schema: [] };
            return toCallableTool(fn, taken);
          });
          onChange(result);
        }}
        size="sm"
      />
    </>
  );
}
