import { useState } from "react";
import { Checkbox, Button, FormLabel, InlineNotification } from "@carbon/react";
import { TestTool } from "@carbon/icons-react";
import {
  toCallableTool,
  toBlockTool,
  BLOCK_TYPES,
  AGENT_TOOL_BLOCK_KEYS,
  type Property,
  type FlowNode,
  type BlockToolSpec,
} from "@flenq/shared";
import { useFunctionsList } from "../hooks/useFunctions";
import { PropertyInspector } from "../PropertyInspector";
import { flowIdFromContext } from "./SecretPicker";
import { testNode } from "~/lib/api";

const TOOL_BLOCKS = [
  { value: "http_request", label: "HTTP Request", tagline: "Call any REST API" },
  { value: "browser", label: "Browser", tagline: "Open pages, extract, interact" },
  { value: "data_store", label: "Data Store", tagline: "Read/write a connected database" },
  { value: "media", label: "Media", tagline: "Save files to storage" },
  { value: "web_search", label: "Web Search", tagline: "Platform (managed), no key needed" },
  { value: "vision", label: "Vision", tagline: "Describe an attached image" },
  { value: "image_gen", label: "Image Generator", tagline: "Generate images from a prompt" },
];

function entryForKey(entry: unknown, key: string): boolean {
  return typeof entry === "string"
    ? entry === key
    : Boolean(entry && typeof entry === "object" && (entry as BlockToolSpec).key === key);
}

function defaultsFor(key: string): Record<string, unknown> | undefined {
  const def = BLOCK_TYPES[key];
  if (!def) return undefined;
  const cfg: Record<string, unknown> = {};
  for (const p of def.properties) {
    if (p.type !== "notice" && p.defaultValue !== undefined) cfg[p.name] = p.defaultValue;
  }
  return Object.keys(cfg).length ? cfg : undefined;
}

function configFor(entry: unknown): Record<string, unknown> {
  return entry && typeof entry === "object" && (entry as BlockToolSpec).config
    ? (entry as BlockToolSpec).config
    : {};
}

type TestState = { running: boolean; ok?: boolean; output?: unknown; error?: string };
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
  const callables = useFunctionsList("callable", functionsRefreshKey);
  const selected: unknown[] = Array.isArray(value) ? value : [];
  const taken = new Set<string>([...AGENT_TOOL_BLOCK_KEYS]);
  const flowId = flowIdFromContext();

  const [openTool, setOpenTool] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestState>>({});

  const toggleBlock = (enabled: boolean, key: string) => {
    if (!enabled) {
      onChange(selected.filter((t) => !entryForKey(t, key)));
      setOpenTool((o) => (o === key ? null : o));
      return;
    }
    onChange([...selected, toBlockTool(key, defaultsFor(key))]);
  };

  const setBlockConfig = (key: string, config: Record<string, unknown>) => {
    onChange(selected.map((t) => (entryForKey(t, key) ? toBlockTool(key, config) : t)));
  };

  const removeCallable = (fnId: string) => {
    onChange(selected.filter((t) => !(typeof t === "object" && t && (t as { subFlow?: string }).subFlow === fnId)));
  };

  const addCallable = (fnId: string) => {
    const fn = callables.find((f) => f.id === fnId);
    onChange([...selected, fn ? toCallableTool(fn, taken) : { name: fnId, subFlow: fnId, label: fnId, schema: [] }]);
  };

  const runTest = async (key: string, config: Record<string, unknown>) => {
    setTests((prev) => ({ ...prev, [key]: { running: true } }));
    try {
      const res = await testNode({ type: key, config, nodeId: `tool-${key}` });
      setTests((prev) => ({ ...prev, [key]: { running: false, ok: res.ok, output: res.output, error: res.error } }));
    } catch (err) {
      setTests((prev) => ({ ...prev, [key]: { running: false, ok: false, error: err instanceof Error ? err.message : String(err) } }));
    }
  };

  return (
    <>
      <FormLabel>{prop.displayName}</FormLabel>
      {prop.description && <p className="cds--label-description">{prop.description}</p>}

      <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
        {TOOL_BLOCKS.map((t) => {
          const checked = selected.some((s) => entryForKey(s, t.value));
          const config = checked ? configFor(selected.find((s) => entryForKey(s, t.value))) : {};
          const open = openTool === t.value;
          const test = tests[t.value];
          const fakeNode: FlowNode = {
            id: `${nodeId}-tool-${t.value}`,
            type: t.value,
            name: t.label,
            position: { x: 0, y: 0 },
            config,
          };
          return (
            <div key={t.value} style={{ border: "1px solid var(--cds-border-subtle-01)", borderRadius: 6, padding: "0.375rem 0.5rem", display: "flex", flexDirection: "column", gap: "0.25rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <Checkbox
                  id={`${nodeId}-tool-${t.value}`}
                  labelText={t.label}
                  checked={checked}
                  onChange={(_evt, data) => toggleBlock(data.checked, t.value)}
                  hideLabel
                />
                <span style={{ fontSize: "0.8125rem", fontWeight: 600 }}>{t.label}</span>
                <span style={{ fontSize: "0.6875rem", color: "var(--cds-text-secondary)", flex: 1 }}>{t.tagline}</span>
                {checked && (
                  <Button kind="ghost" size="sm" onClick={() => setOpenTool(open ? null : t.value)}>
                    {open ? "Hide config" : "Configure"}
                  </Button>
                )}
              </div>
              {checked && (
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", paddingLeft: "1.5rem" }}>
                  <Button kind="tertiary" size="sm" renderIcon={TestTool} onClick={() => runTest(t.value, config)}>
                    Test
                  </Button>
                  {test?.running && <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>Running…</span>}
                  {test && !test.running && test.ok !== undefined && (
                    <InlineNotification
                      kind={test.ok ? "success" : "error"}
                      title={test.ok ? "Works" : "Failed"}
                      subtitle={
                        test.ok
                          ? typeof test.output === "string"
                            ? test.output.slice(0, 240)
                            : JSON.stringify(test.output ?? "").slice(0, 240)
                          : (test.error ?? "").slice(0, 240)
                      }
                      hideCloseButton
                      style={{ margin: 0, minWidth: 0, flex: 1 }}
                    />
                  )}
                </div>
              )}
              {checked && open && (
                <div style={{ borderLeft: "2px solid var(--cds-border-strong-01)", paddingLeft: "0.5rem", display: "flex", flexDirection: "column", gap: "0.375rem" }}>
                  <PropertyInspector
                    node={fakeNode}
                    onChange={(patch) => {
                      if (patch.config) setBlockConfig(t.value, patch.config as Record<string, unknown>);
                    }}
                    onDelete={() => toggleBlock(false, t.value)}
                    onCollapse={() => setOpenTool(null)}
                    bindSources={[]}
                    functionsRefreshKey={functionsRefreshKey}
                    flowId={flowId}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {callables.length > 0 && (
        <div style={{ marginTop: "0.5rem", display: "flex", flexDirection: "column", gap: "0.25rem" }}>
          <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: "0.25rem 0 0.125rem" }}>Callable functions</p>
          {callables.map((fn) => {
            const checked = selected.some((s) => typeof s === "object" && s && (s as { subFlow?: string }).subFlow === fn.id);
            return (
              <div key={fn.id} style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <Checkbox
                  id={`${nodeId}-fn-${fn.id}`}
                  labelText={fn.name}
                  checked={checked}
                  onChange={(_evt, data) => (data.checked ? addCallable(fn.id) : removeCallable(fn.id))}
                  hideLabel
                />
                <span style={{ fontSize: "0.8125rem", fontWeight: 600 }}>{fn.name}</span>
                <span style={{ fontSize: "0.6875rem", color: "var(--cds-text-secondary)", flex: 1 }}>(saved flow)</span>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
