import { useEffect, useState } from "react";
import { TextInput, NumberInput, Toggle, Dropdown, TextArea, InlineNotification, FormLabel } from "@carbon/react";
import type { Property } from "@flenq/shared";
import { DatetimeRenderer } from "./DatetimeRenderer";
import { ConditionBuilder } from "./ConditionBuilder";
import { BindingPicker } from "./BindingPicker";
import { CodeRenderer } from "./CodeRenderer";
import { KeyboardBuilder } from "./KeyboardBuilder";
import { TelegramConfigRenderer, TELEGRAM_CONFIG_PROPS } from "./TelegramConfigRenderer";
import { SwitchBuilder } from "./SwitchBuilder";
import { CronRenderer } from "./CronRenderer";
import { ToolsRenderer } from "./ToolsRenderer";
import { DeclaredOutputsRenderer } from "./DeclaredOutputsRenderer";
import { SecretPicker } from "./SecretPicker";
import { resolveOptions, type ResolvedOptions } from "./options";
import { ModelPicker } from "./ModelPicker";
import { useConnections } from "../hooks/useConnections";
import { useFunctions } from "../hooks/useFunctions";
import type { BindSource } from "./bindings";

export function PropertyRenderer({
  prop,
  value,
  onChange,
  nodeId,
  config,
  blockType,
  bindSources,
  functionsRefreshKey,
  flowId,
}: {
  prop: Property;
  value: unknown;
  onChange: (v: unknown) => void;
  nodeId: string;
  config?: Record<string, unknown>;
  blockType?: string;
  bindSources?: BindSource[];
  functionsRefreshKey?: number;
  flowId?: string;
}) {
  const id = `${nodeId}-${prop.name}`;

  switch (prop.type) {
    case "string": {
      if (prop.name === "cron") return <CronRenderer prop={prop} value={value} onChange={onChange} />;
      const isSecretField = /apiKey|password|token|secret/i.test(prop.name);
      if (isSecretField) {
        // Platform-managed providers don't need a key — hide the field entirely
        // instead of leaving a dead "API key" input. Works for AI/Agent/Vision/
        // image_gen (workers-ai) and web_search (platform).
        // Exception: the agent's standalone image_gen/vision keys are scoped to
        // THEIR OWN model pick, not the main provider — isPropertyVisible decides
        // them (BYOK pick → show, Platform pick → hide), so the main provider
        // must not override that.
        const provider = (config?.provider as string | undefined) ?? "";
        const isStandaloneAgentKey = prop.name === "imageGenApiKey" || prop.name === "visionApiKey";
        if (!isStandaloneAgentKey && (provider === "workers-ai" || provider === "platform")) return null;
        return (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
            <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>{prop.displayName}</p>
            {prop.description && <p className="cds--label-description">{prop.description}</p>}
            <SecretPicker value={(value as string) ?? ""} onChange={onChange} flowId={flowId} />
            <p style={{ fontSize: "0.65rem", color: "var(--cds-text-secondary)", margin: 0 }}>Vault — {flowId ? "dedicated for this flow auto-selected, or pick generic" : "search by name"} — change via Vault tab</p>
          </div>
        );
      }
      const isBindable = (prop as Extract<Property, { type: "string" }>).bindable === true;
      if (isBindable && bindSources && bindSources.length > 0) {
        return (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
              <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>{prop.displayName}</p>
              <BindingPicker
                sources={bindSources}
                onInsert={(snippet) => {
                  const cur = (value as string) ?? "";
                  const el = document.getElementById(id) as HTMLInputElement | null;
                  const s = el?.selectionStart ?? cur.length;
                  const e = el?.selectionEnd ?? cur.length;
                  onChange(cur.slice(0, s) + snippet + cur.slice(e));
                }}
              />
            </div>
            <TextInput
              id={id}
              labelText=""
              placeholder={prop.placeholder}
              value={(value as string) ?? (prop.defaultValue as string) ?? ""}
              onChange={(e) => onChange((e.target as HTMLInputElement).value)}
              helperText={prop.description}
              size="sm"
            />
          </div>
        );
      }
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
    }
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
    case "options":
      return <OptionsField prop={prop} value={value} onChange={onChange} config={config} blockType={blockType} />;
    case "code":
      if (prop.name === "keyboard") {
        return (
          <KeyboardBuilder
            prop={prop as Extract<Property, { type: "code" }>}
            value={value}
            onChange={onChange}
          />
        );
      }
      if (TELEGRAM_CONFIG_PROPS.has(prop.name)) {
        return (
          <TelegramConfigRenderer
            prop={prop as Extract<Property, { type: "code" }>}
            value={value}
            onChange={onChange}
            nodeId={nodeId}
          />
        );
      }
      return <CodeRenderer prop={prop} value={value} onChange={onChange} nodeId={nodeId} bindSources={bindSources} />;
    case "filter":
      return <ConditionBuilder prop={prop} value={value} onChange={onChange} nodeId={nodeId} bindSources={bindSources} />;
    case "collection":
      if (prop.name === "tools") {
        return <ToolsRenderer prop={prop} value={value} onChange={onChange} nodeId={nodeId} functionsRefreshKey={functionsRefreshKey} />;
      }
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
    case "switch":
      return <SwitchBuilder prop={prop} value={value} onChange={onChange} nodeId={nodeId} bindSources={bindSources} />;
    case "datetime":
      return <DatetimeRenderer prop={prop} value={value} onChange={onChange} />;
    default:
      return (
        <TextInput
          id={id}
          labelText={(prop as Property).displayName}
          value={String(value ?? "")}
          onChange={(e) => onChange((e.target as HTMLInputElement).value)}
          size="sm"
        />
      );
  }
}

function OptionsField({
  prop,
  value,
  onChange,
  config,
  blockType,
}: {
  prop: Extract<Property, { type: "options" }>;
  value: unknown;
  onChange: (v: unknown) => void;
  config?: Record<string, unknown>;
  blockType?: string;
}) {
  const id = `opt-${prop.name}`;
  const connectionOptions = useConnections();
  const functionOptions = useFunctions();
  const base: ResolvedOptions =
    (prop.options && prop.options.length > 0 ? prop.options : resolveOptions(prop.loadOptionsMethod, config)) ?? [];
  let options: ResolvedOptions =
    prop.loadOptionsMethod === "connections"
      ? connectionOptions
      : prop.loadOptionsMethod === "functions"
        ? functionOptions
        : base;
  // web_search: bring-your-own providers stay locked behind the block's
  // "Unlock BYO providers" toggle, so the default surface is managed search
  // only. A flow already running on a BYO provider keeps showing it.
  if (blockType === "web_search" && prop.name === "provider" && config?.unlockProviders !== true) {
    const current = config?.provider;
    options = options.filter((o) => o.value === "platform" || o.value === current);
  }
  const items = options.map((o) => ({ id: o.value, text: o.name }));
  const selected = items.find((i) => i.id === value) ?? null;

  const isBrandedList =
    prop.loadOptionsMethod === "aiModels" ||
    prop.loadOptionsMethod === "imageModels" ||
    prop.loadOptionsMethod === "imageGenModels" ||
    prop.loadOptionsMethod === "imageGenModelsAll" ||
    prop.loadOptionsMethod === "visionModels" ||
    prop.loadOptionsMethod === "visionModelsAll" ||
    prop.loadOptionsMethod === "aiProviders" ||
    prop.loadOptionsMethod === "imageGenProviders";

  return (
    <>
      <FormLabel>{prop.displayName}</FormLabel>
      {prop.description && <p className="cds--label-description">{prop.description}</p>}
      {isBrandedList ? (
        <ModelPicker id={id} label={prop.displayName} options={options} value={value} onChange={onChange} />
      ) : (
        <Dropdown
          id={id}
          titleText=""
          label={items.length === 0 ? "No options" : prop.displayName}
          items={items}
          itemToString={(i) => (i ? i.text : "")}
          selectedItem={selected}
          onChange={({ selectedItem }) => onChange(selectedItem?.id)}
          size="sm"
        />
      )}
    </>
  );
}
