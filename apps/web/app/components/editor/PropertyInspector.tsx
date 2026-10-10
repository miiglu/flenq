import { Button, InlineNotification, Stack, Tile, CodeSnippet, TextInput, NumberInput, Dropdown } from "@carbon/react";
import { TrashCan, Close, Download as ExportIcon, ImportExport, TestTool } from "@carbon/icons-react";
import { BLOCK_TYPES } from "@flenq/shared";
import type { FlowNode, AuditFinding } from "@flenq/shared";
import { PropertyRenderer } from "./property-renderers";
import { flowIdFromContext } from "./property-renderers/SecretPicker";
import { DataStoreRenderer } from "./property-renderers/DataStoreRenderer";
import { DataChangeRenderer } from "./property-renderers/DataChangeRenderer";
import { FunctionBlockRenderer } from "./property-renderers/FunctionBlockRenderer";
import { ScriptRenderer } from "./property-renderers/ScriptRenderer";
import { DeclaredOutputsRenderer } from "./property-renderers/DeclaredOutputsRenderer";
import type { BindSource } from "./property-renderers/bindings";

function exportNode(node: FlowNode) {
  const payload = { type: node.type, config: node.config, name: node.name, position: node.position };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${node.id}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function importNode(node: FlowNode, onImportNode: (n: FlowNode) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "application/json,.json";
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const type = parsed.type ?? node.type;
        if (!BLOCK_TYPES[type]) throw new Error(`Unknown block type: ${type}`);
        onImportNode({
          id: node.id,
          type,
          position: node.position,
          name: parsed.name ?? BLOCK_TYPES[type].displayName,
          config: parsed.config ?? {},
        });
      } catch (e) {
        alert(`Import failed: ${(e as Error).message}`);
      }
    };
    reader.readAsText(file);
  };
  input.click();
}

/**
 * Conditional field visibility based on block config.
 * e.g. trigger_scheduler in "cron" mode hides `fireAt`; "fireAt" hides `cron`.
 */
function isPropertyVisible(node: FlowNode, propName: string): boolean {
  // Retries/timeout render in their own dedicated section at the bottom —
  // never in the generic list (the catalog injects them into block properties).
  if (propName === "retryCount" || propName === "retryBackoff" || propName === "stepTimeout") return false;
  const cfg = node.config ?? {};
  if (node.type === "trigger_scheduler") {
    const mode = cfg.mode ?? "cron";
    if (mode === "fireAt" && propName === "cron") return false;
    if (mode === "cron" && propName === "fireAt") return false;
  }
  if (node.type === "web_search") {
    const provider = (cfg.provider as string) ?? "platform";
    const endpoint = typeof cfg.endpoint === "string" ? (cfg.endpoint as string).trim() : "";
    const unlocked = cfg.unlockProviders === true;
    if (provider === "platform" && propName === "apiKey") return false;
    if (provider !== "google" && propName === "cx") return false;
    // Managed search needs no key of any kind, and the engine pick (Ceramic /
    // Exa / Linkup) stays on the engine side — the gateway decides which one
    // answers. Neither knob belongs on the panel.
    if (propName === "byokAlias" || propName === "searchProvider") return false;
    // SearXNG self-host is an advanced override: only with BYO unlocked or an
    // endpoint already set — otherwise Platform just shows the managed engine.
    if ((propName === "endpoint" || propName === "noticeSearxng") && !endpoint && !unlocked) return false;
    if (provider !== "platform" && propName === "noticeSearxng") return false;
  }
  if (node.type === "ai" || node.type === "agent") {
    const provider = (cfg.provider as string) ?? "workers-ai";
    if ((provider === "workers-ai" || provider === "platform") && propName === "apiKey") return false;
    if (node.type === "agent") {
      // The image_gen and vision tools are standalone from the agent's main
      // provider. Their own key fields only matter for BYOK picks (OpenAI /
      // Gemini / Claude models that need a key) — Platform (@cf/…) models use
      // the bound AI resource, so both fields hide by default.
      if (propName === "imageGenApiKey") {
        const genModel = (cfg.imageGenModel as string) ?? "";
        const byokImage = genModel.startsWith("openai/") || genModel.startsWith("gemini/");
        if (!byokImage) return false;
      }
      if (propName === "visionApiKey") {
        const vision = (cfg.visionModel as string) ?? "";
        const byokVision = /^(openai|gemini|claude|replicate)\//.test(vision);
        if (!byokVision) return false;
      }
    }
  }
  if (node.type === "telegram_output") {
    // Only the config matching the chosen Reply type shows, so no unused
    // (or internal-looking) config sits on the panel.
    const kind = (cfg.kind as string) ?? "text";
    if (kind !== "text" && propName === "text") return false;
    if (kind !== "poll" && propName === "pollConfig") return false;
    if (kind !== "contact" && propName === "contactConfig") return false;
    if (kind !== "location" && propName === "locationConfig") return false;
    if (kind !== "venue" && propName === "venueConfig") return false;
  }
  if (node.type === "media") {
    const operation = (cfg.operation as string) ?? "put";
    // Only "store" takes content, file name and content type. "retrieve"/"delete"
    // just need a key.
    if (operation !== "put" && (propName === "data" || propName === "fileName" || propName === "contentType")) {
      return false;
    }
  }
  if (node.type === "image_gen") {
    // The reference-image field only matters for edit/img2img-capable models
    // (FLUX.2, SDXL, gpt-image, Nano Banana). FLUX.1 Schnell generates from
    // text only, so the field stays hidden until an editing model is picked.
    const model = (cfg.model as string) ?? "";
    if (propName === "image" && !imageGenSupportsRef(model)) return false;
  }
  if (node.type === "trigger_data_change") {
    const watchMode = (cfg.watchMode as string) ?? "platform";
    // Interval only matters in Poll mode; platform/webhook fire on their own.
    if (watchMode !== "poll" && propName === "pollInterval") return false;
  }
  return true;
}

/** True when a model can edit / img2img from a reference image (vs FLUX.1's
 *  text-only generation). Empty config (default FLUX.1) → false, so the
 *  reference field hides until an editing model is actually picked. */
function imageGenSupportsRef(model: string): boolean {
  return (
    model.includes("flux-2") ||
    model.includes("stable-diffusion-xl") ||
    model.startsWith("openai/") ||
    model.startsWith("gemini/")
  );
}

// Engine media is stored under a relative `/media/{key}` proxy path served by
// the engine worker. Prefix it with the engine host (same derivation as
// ChatPanel) so test outputs of image_gen/media blocks render as thumbnails.
const env = import.meta.env as Record<string, string | undefined>;
function engineBase(): string {
  const engine = env["VITE_ENGINE_URL"];
  if (engine) return engine.replace(/\/$/, "");
  const api = env["VITE_API_URL"];
  if (api) return api.replace("-api-", "-engine-").replace(/\/$/, "");
  return "";
}
function resolveMediaUrl(url: string): string {
  if (!url || /^(https?:)?\/\//.test(url) || /^(data|blob):/i.test(url)) return url;
  const base = engineBase();
  if (!base) return url;
  return `${base}${url.startsWith("/") ? "" : "/"}${url}`;
}
/** Pull a previewable image URL out of a node test output if it produced one.
 *  Handles the direct image_gen/media artifact `{url, contentType, kind}`; an
 *  agent run's `media[]` list (carried tool-produced media); and a node whose
 *  output arrived as stringified JSON. */
function imagePreviewFromOutput(out: unknown): string | null {
  let value: unknown = out;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  const pick = (m: Record<string, unknown>): string | null => {
    const url = typeof m.url === "string" ? m.url : "";
    const kind = typeof m.kind === "string" ? m.kind : "";
    const ct = typeof m.contentType === "string" ? m.contentType : "";
    const isImage =
      kind === "image" || ct.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg)$/i.test(url);
    return isImage && url ? resolveMediaUrl(url) : null;
  };
  const direct = pick(o);
  if (direct) return direct;
  const media = o.media;
  if (Array.isArray(media)) {
    for (const m of media) {
      if (!m || typeof m !== "object") continue;
      const got = pick(m as Record<string, unknown>);
      if (got) return got;
    }
  }
  return null;
}

export function PropertyInspector({
  node,
  onChange,
  onDelete,
  onCollapse,
  onImportNode,
  onEditFunction,
  onDeleteFunction,
  bindSources,
  functionsRefreshKey,
  onTest,
  lastOutput,
  flowId,
  onOpenChat,
  onRefreshScripts,
  telegram,
  onConnectTelegram,
  findings,
}: {
  node: FlowNode | null;
  onChange: (patch: Partial<FlowNode>) => void;
  onDelete: () => void;
  onCollapse?: () => void;
  onImportNode?: (node: FlowNode) => void;
  onEditFunction?: (fnId: string, fnName: string) => void;
  onDeleteFunction?: (fnId: string) => void;
  bindSources?: BindSource[];
  functionsRefreshKey?: number;
  onTest?: (nodeId: string) => void;
  lastOutput?: unknown;
  flowId?: string;
  onOpenChat?: () => void;
  onRefreshScripts?: () => void;
  /** Flow-level Telegram bot wiring (input/output blocks show connect state). */
  telegram?: { connected: boolean; botUsername: string | null } | null;
  onConnectTelegram?: () => void;
  /** Flow-audit findings for THIS node — inline under matching fields. */
  findings?: AuditFinding[];
}) {
  if (!node) {
    return (
      <div style={{ width: "100%", background: "var(--cds-layer-01)", padding: "0.75rem", flex: 1, minHeight: 0, overflow: "auto" }}>
        <Tile style={{ padding: "0.75rem" }}>
          <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>Select a node to edit its properties.</p>
        </Tile>
      </div>
    );
  }

  const def = BLOCK_TYPES[node.type];
  if (!def) {
    return (
      <div style={{ width: "100%", padding: "0.75rem", flex: 1, minHeight: 0, overflow: "auto" }}>
        <InlineNotification kind="error" title="Unknown block type" subtitle={node.type} hideCloseButton />
      </div>
    );
  }
  const previewSrc = imagePreviewFromOutput(lastOutput);

  // ── Flow-audit findings (docs/flow-audit-v1.md) ────────────────────────
  const nodeFindings = findings ?? [];
  // Custom renderers own their layout (sql/code don't render in the generic
  // property loop), so every finding for them surfaces in the top list.
  const isCustomRenderer =
    node.type === "data_store" || node.type === "trigger_data_change" || node.type === "custom" || node.type === "run_code";
  const topLevelFindings = nodeFindings.filter((f) => !f.path || isCustomRenderer);
  const fieldFindings = (path: string): AuditFinding[] =>
    isCustomRenderer ? [] : nodeFindings.filter((f) => f.path === path);
  const findingColor = (f: AuditFinding): string => (f.level === "error" ? "#da1e28" : "#8e6a00");
  const findingLine = (f: AuditFinding): string =>
    `${f.level === "error" ? "✕" : "⚠"} ${f.message}${f.fix ? ` · ${f.fix}` : ""}`;

  const outValue = (() => {
    if (typeof lastOutput === "string") {
      try {
        return JSON.parse(lastOutput as string);
      } catch {
        return lastOutput;
      }
    }
    return lastOutput;
  })();

  // Reuse the same output renderer the Function/Script blocks use: each top-level
  // field shows a typed live preview with expand-to-JSON. Non-object outputs fall
  // back to the raw snippet.
  const outputPaths =
    outValue && typeof outValue === "object" && !Array.isArray(outValue)
      ? Object.keys(outValue as Record<string, unknown>).slice(0, 40)
      : [];

  return (
    <div style={{ width: "100%", display: "flex", flexDirection: "column", background: "var(--cds-layer-01)", flex: 1, minHeight: 0, overflow: "hidden" }}>
      <div style={{ padding: "0.75rem 1rem", borderBottom: "1px solid var(--cds-border-subtle-01)", display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0 }}>
        <div style={{ overflow: "hidden" }}>
          <h4 style={{ fontFamily: "Geist", fontWeight: 600, fontSize: "0.875rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{def.displayName}</h4>
          <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>{node.type}</span>
        </div>
        <div style={{ display: "flex", gap: "0.25rem", flexShrink: 0 }}>
          {onCollapse && (
            <Button kind="ghost" size="sm" renderIcon={Close} iconDescription="Collapse inspector" tooltipPosition="bottom" hasIconOnly onClick={onCollapse} />
          )}
          <Button kind="ghost" size="sm" renderIcon={ExportIcon} iconDescription="Export node as JSON" tooltipPosition="bottom" hasIconOnly onClick={() => exportNode(node)} />
          {onImportNode && (
            <Button kind="ghost" size="sm" renderIcon={ImportExport} iconDescription="Import node from JSON" tooltipPosition="bottom" hasIconOnly onClick={() => importNode(node, onImportNode)} />
          )}
          <Button kind="danger--ghost" size="sm" renderIcon={TrashCan} iconDescription="Delete node" tooltipPosition="bottom" hasIconOnly onClick={onDelete} />
          {onTest && <Button kind="ghost" size="sm" renderIcon={TestTool} iconDescription="Test this block" tooltipPosition="bottom" hasIconOnly onClick={() => onTest(node.id)} />}
        </div>
      </div>
      {(node.type === "telegram_input" || node.type === "telegram_output") && telegram && (
        <div
          style={{
            padding: "0.5rem 1rem",
            borderBottom: "1px solid var(--cds-border-subtle-01)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.5rem",
            flexShrink: 0,
          }}
        >
          {telegram.connected ? (
            <span style={{ fontSize: "0.75rem", color: "var(--cds-support-success)", fontWeight: 600 }}>
              Connected{telegram.botUsername ? ` as @${telegram.botUsername}` : ""} ✓
            </span>
          ) : (
            <>
              <span style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>Not connected</span>
              {onConnectTelegram && (
                <Button size="sm" onClick={onConnectTelegram}>
                  Connect bot
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {topLevelFindings.length > 0 && (
        <div
          style={{
            padding: "0.5rem 1rem",
            borderBottom: "1px solid var(--cds-border-subtle-01)",
            display: "flex",
            flexDirection: "column",
            gap: "0.3rem",
            flexShrink: 0,
            maxHeight: "30%",
            overflowY: "auto",
          }}
        >
          {topLevelFindings.map((f, i) => (
            <p key={i} style={{ fontSize: "0.7rem", margin: 0, lineHeight: 1.35, color: findingColor(f) }}>
              {findingLine(f)}
            </p>
          ))}
        </div>
      )}
      <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden", padding: "0.75rem" }}>
        <Stack gap={4}>
          <TextInput
            id={`${node.id}-block-name`}
            labelText="Block name"
            helperText="Optional — shown on the canvas. Leave blank for default."
            value={node.name ?? ""}
            placeholder={def.displayName}
            onChange={(e) => onChange({ name: e.target.value })}
          />
          {node.type === "trigger_scheduler" && (
            <div style={{ padding: "0.5rem 0.625rem", background: "var(--cds-layer-accent)", borderLeft: "3px solid var(--cds-border-inverse)", borderRadius: 4, fontSize: "0.75rem", color: "var(--cds-text-secondary)", lineHeight: 1.4 }}>
              <strong style={{ color: "var(--cds-text-primary)", display: "block", marginBottom: "0.125rem" }}>Run behavior</strong>
              Trigger keeps running when deployed (continuous cron).
              <br />
              In canvas / test mode it fires once and stops — so previews never leave a lingering schedule behind.
            </div>
          )}
          {(node.type === "chat_input" || node.type === "chat_output") && ((node.config.channel as string | undefined) ?? "web-chat") === "web-chat" && onOpenChat && (
            <Button kind="primary" size="sm" onClick={onOpenChat} style={{ width: "100%" }}>
              Open Chat
            </Button>
          )}
          {node.type === "data_store" ? (
            <DataStoreRenderer node={node} onChange={onChange} bindSources={bindSources} functionsRefreshKey={functionsRefreshKey} />
          ) : node.type === "trigger_data_change" ? (
            <DataChangeRenderer node={node} onChange={onChange} bindSources={bindSources} functionsRefreshKey={functionsRefreshKey} lastOutput={lastOutput} />
          ) : node.type === "custom" ? (
            <FunctionBlockRenderer
              node={node}
              onChange={onChange}
              onEditFunction={onEditFunction}
              onDeleteFunction={onDeleteFunction}
              bindSources={bindSources}
              functionsRefreshKey={functionsRefreshKey}
            />
          ) : node.type === "run_code" ? (
            <ScriptRenderer node={node} onChange={onChange} onRefreshScripts={onRefreshScripts} bindSources={bindSources} functionsRefreshKey={functionsRefreshKey} lastOutput={lastOutput} />
          ) : (
            <>
              {def.properties
                .filter((prop) => isPropertyVisible(node, prop.name))
                .map((prop) => {
                  if (prop.name === "declaredOutputs") {
                    return (
                      <DeclaredOutputsRenderer
                        key={prop.name}
                        value={node.config[prop.name]}
                        onChange={(v) => onChange({ config: { ...node.config, [prop.name]: v } })}
                        lastOutput={lastOutput}
                      />
                    );
                  }
                  const inline = fieldFindings(prop.name);
                  return (
                    <div key={prop.name}>
                      <PropertyRenderer
                        prop={prop}
                        value={node.config[prop.name]}
                        onChange={(v) => onChange({ config: { ...node.config, [prop.name]: v } })}
                        nodeId={node.id}
                        config={node.config}
                        blockType={node.type}
                        bindSources={bindSources}
                        functionsRefreshKey={functionsRefreshKey}
                        flowId={flowId ?? flowIdFromContext()}
                      />
                      {inline.map((f, i) => (
                        <p
                          key={i}
                          style={{ fontSize: "0.7rem", margin: "0.15rem 0 0", lineHeight: 1.35, color: findingColor(f) }}
                        >
                          {findingLine(f)}
                        </p>
                      ))}
                    </div>
                  );
                })}
              {def.properties.filter((prop) => isPropertyVisible(node, prop.name)).length === 0 && (
                <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>No configurable properties.</p>
              )}
            </>
          )}
          {/* Retries — ONE system: runExecutor passes retryCount/retryBackoff/
              stepTimeout to the durable step, which executes the retries and
              reports its real attempt count to the timeline and Runs column. */}
          <div style={{ borderTop: "1px solid var(--cds-border-subtle-01)", paddingTop: "0.75rem" }}>
            <div style={{ fontSize: "0.7rem", fontWeight: 600, color: "var(--cds-text-secondary)", marginBottom: "0.5rem" }}>
              Retries & timeout
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
              <NumberInput
                id={`${node.id}-retry-count`}
                label="Retries"
                min={0}
                max={5}
                step={1}
                value={Number(node.config.retryCount ?? 0) || 0}
                onChange={(_e, { value: v }) =>
                  onChange({ config: { ...node.config, retryCount: Math.max(0, Math.min(5, Number(v) || 0)) } })
                }
                helperText="0 = no retry"
                size="sm"
                hideSteppers={false}
                style={{ width: "100%" }}
              />
              <Dropdown
                id={`${node.id}-retry-backoff`}
                titleText=""
                label="Backoff"
                items={["fixed", "exponential"]}
                selectedItem={node.config.retryBackoff === "exponential" ? "exponential" : "fixed"}
                onChange={({ selectedItem }) => onChange({ config: { ...node.config, retryBackoff: selectedItem ?? "fixed" } })}
                size="sm"
                style={{ width: "100%" }}
              />
              <Dropdown
                id={`${node.id}-step-timeout`}
                titleText=""
                label="Timeout"
                items={["default", "30 seconds", "1 minute", "5 minutes", "30 minutes"]}
                selectedItem={typeof node.config.stepTimeout === "string" && node.config.stepTimeout ? node.config.stepTimeout : "default"}
                onChange={({ selectedItem }) => {
                  const next = { ...node.config };
                  if (selectedItem && selectedItem !== "default") next.stepTimeout = selectedItem;
                  else delete next.stepTimeout;
                  onChange({ config: next });
                }}
                size="sm"
                style={{ width: "100%" }}
              />
            </div>
            <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: "0.4rem 0 0" }}>
              Failed attempts are journaled and appear live in the run timeline, and the Runs page counts them per run. Backoff: fixed 1s, exponential 1s, 2s, 4s… Timeout applies per attempt (default 10 minutes).
            </p>
          </div>
          {lastOutput !== undefined && (
            <div style={{ background: "var(--cds-layer-02)", border: "1px solid var(--cds-border-subtle-01)", borderRadius: 4, padding: "0.5rem" }}>
              <div style={{ fontSize: "0.7rem", fontWeight: 600, color: "var(--cds-text-secondary)", marginBottom: "0.35rem" }}>Last test output</div>
              {previewSrc && (
                <a href={previewSrc} target="_blank" rel="noreferrer" title="Open image" style={{ display: "block", borderRadius: 6, overflow: "hidden", border: "1px solid var(--cds-border-subtle-01)", marginBottom: "0.5rem" }}>
                  <img src={previewSrc} alt="Generated image" loading="lazy" style={{ display: "block", width: "100%", maxHeight: 220, objectFit: "cover" }} />
                </a>
              )}
              {outputPaths.length > 0 ? (
                <DeclaredOutputsRenderer value={outputPaths} onChange={() => {}} lastOutput={outValue} readOnly />
              ) : (
                <CodeSnippet type="multi" feedback="Copied to clipboard" wrapText>
                  {JSON.stringify(outValue, null, 2)}
                </CodeSnippet>
              )}
            </div>
          )}
        </Stack>
      </div>
    </div>
  );
}
