import { useMemo, useState } from "react";
import { Search, SideNav, SideNavItems, SideNavLink, SideNavMenu } from "@carbon/react";
import { BLOCK_TYPES } from "@flenq/shared";
import { CATALOG_GROUP } from "@flenq/shared";
import {
  Calendar,
  Plug,
  Branch,
  Split,
  Time,
  DataBase,
  Book,
  Api,
  Screen,
  Search as SearchIcon,
  ChatLaunch,
  Chat,
  Send,
  Document,
  AiGenerate,
  Chip,
  FunctionMath,
  Flow,
  Hearing,
  DataTable,
  Image,
  ImageCopy,
  ReadingGlasses,
  Code,
} from "@carbon/icons-react";
import { useFunctionsList } from "./hooks/useFunctions";
import { useScriptsList } from "./hooks/useScripts";
import { TelegramBrand } from "../TelegramBrand";

const iconMap: Record<string, React.ComponentType<{ size?: number }>> = {
  trigger_http_webhook: Plug,
  trigger_scheduler: Calendar,
  wait_for_inbound: Hearing,
  trigger_data_change: DataTable,
  condition: Branch,
  switch: Split,
  delay: Time,
  data_store: DataBase,
  http_request: Api,
  browser: Screen,
  chat_input: ChatLaunch,
  chat_output: Send,
  ai: AiGenerate,
  agent: Chip,
  vision: ReadingGlasses,
  image_gen: ImageCopy,
  memory: Book,
  media: Document,
  web_search: SearchIcon,
  run_code: Code,
  telegram_input: TelegramBrand,
  telegram_output: TelegramBrand,
};

const groupOrder = [
  CATALOG_GROUP.Triggers,
  CATALOG_GROUP.Logic,
  CATALOG_GROUP.Ai,
  CATALOG_GROUP.Data,
  CATALOG_GROUP.Channel,
  CATALOG_GROUP.Browser,
  CATALOG_GROUP.Chat,
  CATALOG_GROUP.Integrations,
];

const groupTitles: Record<string, string> = {
  [CATALOG_GROUP.Triggers]: "Triggers",
  [CATALOG_GROUP.Logic]: "Logic",
  [CATALOG_GROUP.Ai]: "AI",
  [CATALOG_GROUP.Data]: "Data",
  [CATALOG_GROUP.Channel]: "Channels",
  [CATALOG_GROUP.Browser]: "Browser",
  [CATALOG_GROUP.Chat]: "Chat",
  [CATALOG_GROUP.Integrations]: "Integrations",
};

export function BlockPalette({
  onAdd,
  collapsed = false,
  refreshKey,
}: {
  onAdd: (type: string, initialConfig?: Record<string, unknown>) => void;
  collapsed?: boolean;
  onToggle?: () => void;
  refreshKey?: number;
}) {
  const [q, setQ] = useState("");
  const functions = useFunctionsList(undefined, refreshKey);
  const scripts = useScriptsList(refreshKey);

  const groups = useMemo(() => {
    const byGroup = new Map<string, Array<{ type: string; displayName: string }>>();
    for (const [type, def] of Object.entries(BLOCK_TYPES)) {
      // `custom` (Function) blocks are added from the Functions section, not the
      // block catalog, so we don't surface them as a generic draggable block.
      if (type === "custom") continue;
      if (q && !def.displayName.toLowerCase().includes(q.toLowerCase()) && !type.includes(q.toLowerCase())) continue;
      const g = def.group ?? "other";
      const arr = byGroup.get(g) ?? [];
      arr.push({ type, displayName: def.displayName });
      byGroup.set(g, arr);
    }
    return groupOrder.map((g) => [g, byGroup.get(g) ?? []] as const).filter(([, arr]) => arr.length > 0);
  }, [q]);

  // Left only Carbon SideNav isRail — 48 rail ↔ 256 expanded
  // Fix: make inline (not fixed) so it doesn't overlay lower status bar
  return (
    <SideNav
      isRail
      expanded={!collapsed}
      isFixedNav={false}
      enterDelayMs={0}
      aria-label="Blocks"
      style={
        {
          background: "var(--cds-layer-01)",
          borderRight: "1px solid var(--cds-border-subtle-01)",
          position: "relative",
          top: 0,
          height: "100%",
          flexShrink: 0,
          marginTop: 0,
          paddingTop: 0,
        } as never
      }
    >
      <SideNavItems>
        <div style={{ padding: collapsed ? "0.5rem" : "0.75rem 1rem", borderBottom: "1px solid var(--cds-border-subtle-01)" }}>
          {!collapsed && (
            <>
              <div style={{ fontFamily: "Geist", fontWeight: 600, fontSize: "0.875rem", marginBottom: "0.5rem" }}>Blocks</div>
              <Search size="sm" labelText="Search blocks" placeholder="Search blocks" value={q} onChange={(e) => setQ((e.target as HTMLInputElement).value)} />
            </>
          )}
          {collapsed && <div style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", textAlign: "center" }}>Blocks</div>}
        </div>
        {collapsed
          ? // Rail: icons only, flat, no chevron — icons keep same order as expanded
          groups.flatMap(([, blocks]) =>
            blocks.map(({ type, displayName }) => {
              const Icon = iconMap[type] ?? Document;
              return (
                <SideNavLink
                  key={type}
                  renderIcon={Icon}
                  onClick={() => onAdd(type)}
                  draggable
                  onDragStart={(e: React.DragEvent) => {
                    e.dataTransfer.setData("application/reactflow", type);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                >
                  {displayName}
                </SideNavLink>
              );
            }),
          )
          : groups.map(([group, blocks]) => (
            <SideNavMenu key={group} title={groupTitles[group] ?? group} defaultExpanded isActive={false}>
              {blocks.map(({ type, displayName }) => {
                const Icon = iconMap[type] ?? Document;
                return (
                  <SideNavLink
                    key={type}
                    renderIcon={Icon}
                    onClick={() => onAdd(type)}
                    draggable
                    onDragStart={(e: React.DragEvent) => {
                      e.dataTransfer.setData("application/reactflow", type);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                  >
                    {displayName}
                  </SideNavLink>
                );
              })}
            </SideNavMenu>
          ))}
        {functions.length > 0 && (
          <SideNavMenu key="functions" title="Functions" defaultExpanded isActive={false}>
            {functions.map((fn) => (
              <SideNavLink
                key={fn.id}
                renderIcon={fn.kind === "callable" ? Flow : FunctionMath}
                onClick={() => onAdd("custom", { subFlow: fn.id, label: fn.name })}
                draggable
                onDragStart={(e: React.DragEvent) => {
                  e.dataTransfer.setData("application/flenq-function", JSON.stringify({ subFlow: fn.id, label: fn.name }));
                  e.dataTransfer.effectAllowed = "move";
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, width: "100%" }}>
                  {fn.name}
                  {fn.kind === "callable" && (
                    <span
                      style={{
                        fontSize: "0.55rem",
                        fontWeight: 600,
                        padding: "1px 5px",
                        borderRadius: 3,
                        background: "var(--cds-tag-background-purple)",
                        color: "var(--cds-text-primary)",
                        whiteSpace: "nowrap",
                        marginLeft: "auto",
                      }}
                    >
                      agent tool
                    </span>
                  )}
</span>
                </SideNavLink>
              ))}
            </SideNavMenu>
          )}
          {scripts.length > 0 && (
            <SideNavMenu key="scripts" title="Scripts" defaultExpanded isActive={false}>
              {scripts.map((script) => (
                <SideNavLink
                  key={script.id}
                  renderIcon={Code}
                  onClick={() => onAdd("run_code", { scriptId: script.id, label: script.name })}
                  draggable
                  onDragStart={(e: React.DragEvent) => {
                    e.dataTransfer.setData("application/flenq-script", JSON.stringify({ scriptId: script.id, label: script.name }));
                    e.dataTransfer.effectAllowed = "move";
                  }}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, width: "100%" }}>
                    {script.name}
                  </span>
                </SideNavLink>
              ))}
            </SideNavMenu>
          )}
        </SideNavItems>
    </SideNav>
  );
}
