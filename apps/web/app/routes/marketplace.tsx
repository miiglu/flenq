import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import {   Section,
  Grid,
  Column,
  Heading,
  Stack,
  Button,
  Tag,
  Tile,
  Link, Search, InlineLoading, Modal } from "@carbon/react";
import { ArrowRight, Time, Automatic, DataBase, Flow } from "@carbon/icons-react";
import { TEMPLATES } from "~/components/editor/templates";
import { BLOCK_TYPES } from "@flenq/shared";
import { MarketingShell, PageHero, CtaBand, CardRow } from "~/components/marketing/MarketingShell";

const PAGE_TITLE = "Flenq Marketplace · Ready-made agent blueprints";
const PAGE_DESCRIPTION =
  "Browse ready-made Flenq blueprints: Telegram support bots, AI agent tools, research and commerce automations. Open any one on the canvas and make it yours.";

export function meta() {
  return [
    { title: PAGE_TITLE },
    { name: "description", content: PAGE_DESCRIPTION },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "Flenq" },
    { property: "og:title", content: PAGE_TITLE },
    { property: "og:description", content: PAGE_DESCRIPTION },
    { property: "og:url", content: "https://flenq.com/marketplace" },
  ];
}

type Category = "all" | "telegram" | "agents" | "data" | "commerce";

const CATEGORIES: Array<{ id: Category; label: string }> = [
  { id: "all", label: "Everything" },
  { id: "telegram", label: "Telegram" },
  { id: "agents", label: "Agents & chat" },
  { id: "data", label: "Data & HTTP" },
  { id: "commerce", label: "Commerce" },
];

/** Category inference from the block types a template wires together. */
function categorise(nodeTypes: string[]): Category[] {
  const has = (t: string) => nodeTypes.includes(t);
  const cats: Category[] = [];
  if (nodeTypes.some((t) => t.startsWith("telegram"))) cats.push("telegram");
  if (has("ai") || has("agent") || has("chat_input") || has("chat_output")) cats.push("agents");

  if (has("data_store") || has("http_request") || has("web_search") || has("media")) cats.push("data");
  if (has("data_store") || has("http_request")) cats.push("commerce");
  return cats.length ? cats : ["agents"];
}

/** Human labels for the block types a template uses, most important first. */
const BLOCK_LABELS: Record<string, string> = {
  ai: "AI",
  agent: "Agent",
  telegram_input: "Telegram",
  telegram_output: "Telegram out",
  chat_input: "Chat in",
  chat_output: "Chat out",
  wait_for_inbound: "Wait for event",
  data_store: "Database",
  http_request: "HTTP",
  web_search: "Web search",
  condition: "Condition",
  switch: "Router",
  run_code: "Script",
  custom: "Function",
  media: "Media",
  trigger_schedule: "Schedule",
  trigger_http_webhook: "Webhook",
};

function blocksOf(template: { nodes: Array<{ type: string }> }): string[] {
  return [...new Set(template.nodes.map((n) => n.type))];
}

/** One grid card: the template plus the derived labels used to filter and show it. */
type Entry = {
  template: (typeof TEMPLATES)[number];
  types: string[];
  categories: Category[];
  highlights: string[];
};

export default function Marketplace() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("all");
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Entry | null>(null);

  const entries = useMemo(
    () =>
      TEMPLATES.map((t) => {
        const types = blocksOf(t);
        return {
          template: t,
          types,
          categories: categorise(types),
          highlights: types.map((x) => BLOCK_LABELS[x] ?? (BLOCK_TYPES[x]?.displayName ?? x)),
        };
      }),
    [],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (category !== "all" && !e.categories.includes(category)) return false;
      if (!q) return true;
      return (
        e.template.name.toLowerCase().includes(q) ||
        e.template.description.toLowerCase().includes(q) ||
        e.template.business.toLowerCase().includes(q) ||
        e.highlights.some((h) => h.toLowerCase().includes(q))
      );
    });
  }, [entries, query, category]);

  const open = (id: string) => {
    // The editor route is reachable while signed out (it falls back to a local
    // draft), so "Use this" works either way; authed users land in their flows.
    setLoadingId(id);
    navigate(`/editor?template=${encodeURIComponent(id)}`);
  };

  return (
    <MarketingShell>

      <Section style={{ paddingTop: "4rem", paddingBottom: "2rem" }}>
        <Grid>
          <Column sm={4} md={8} lg={16}>
            <Stack gap={5}>
              <Tag type="teal" size="sm" style={{ width: "fit-content" }}>
                {entries.length} blueprints
              </Tag>
              <Heading style={{ fontSize: "clamp(2rem, 4.5vw, 3rem)", fontWeight: 800, lineHeight: 1.1 }}>
                Start from something that already works.
              </Heading>
              <p style={{ fontSize: "1.05rem", color: "var(--cds-text-secondary)", lineHeight: 1.65, maxWidth: 680, margin: 0 }}>
                Every blueprint is a real flow on a real canvas, not a screenshot. Open one, hit Run to watch it execute
                block by block, then change whatever does not fit your business. It is the fastest way to see what Flenq
                can do before you wire a single block yourself.
              </p>
            </Stack>
          </Column>
        </Grid>
      </Section>

      <Section style={{ paddingTop: 0, paddingBottom: "1.5rem" }}>
        <Grid>
          <Column sm={4} md={8} lg={16}>
            <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "flex-end" }}>
              <div style={{ flex: "1 1 18rem", maxWidth: "28rem" }}>
                <Search
                  id="marketplace-search"
                  size="lg"
                  labelText="Search blueprints"
                  placeholder="support, poll, research..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                {CATEGORIES.map((c) => (
                  <Button
                    key={c.id}
                    size="md"
                    kind={category === c.id ? "primary" : "tertiary"}
                    onClick={() => setCategory(c.id)}
                  >
                    {c.label}
                  </Button>
                ))}
              </div>
            </div>
          </Column>
        </Grid>
      </Section>

      <Section style={{ paddingTop: 0, paddingBottom: "4rem" }}>
        <div className="flenq-blueprint-grid">
          {filtered.map((e) => (
            <div
              key={e.template.id}
              role="button"
              tabIndex={0}
              onClick={() => setDetail(e)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  setDetail(e);
                }
              }}
              style={{ height: "100%", cursor: "pointer", borderRadius: 4 }}
            >
              <Tile style={{ height: "100%", display: "flex", flexDirection: "column", padding: 0 }}>
                {/* Screenshot placeholder: swap this block for an <img> once we have art. */}
                <div
                  style={{
                    height: 110,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: "linear-gradient(135deg, rgba(20,184,166,0.18), rgba(14,165,233,0.10))",
                    borderBottom: "1px solid var(--cds-border-subtle-01)",
                  }}
                >
                  <Flow size={40} style={{ color: "var(--cds-interactive)" }} />
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem", padding: "1rem", flex: 1 }}>
                  <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                    <Tag type="purple" size="sm">
                      {e.template.business}
                    </Tag>
                    {e.categories.slice(0, 1).map((c) => (
                      <Tag key={c} type="gray" size="sm">
                        {CATEGORIES.find((x) => x.id === c)?.label}
                      </Tag>
                    ))}
                  </div>

                  <Heading style={{ fontSize: "1.1rem", overflowWrap: "anywhere" }}>{e.template.name}</Heading>

                  {/* Same 3 lines for every card, so every card lines up. */}
                  <p
                    style={{
                      color: "var(--cds-text-secondary)",
                      fontSize: "0.88rem",
                      lineHeight: 1.6,
                      margin: 0,
                      minHeight: "4.25rem",
                      overflowWrap: "anywhere",
                      display: "-webkit-box",
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                    }}
                  >
                    {e.template.description}
                  </p>

                  <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                    {e.highlights.slice(0, 4).map((h) => (
                      <Tag key={h} type="blue" size="sm">
                        {h}
                      </Tag>
                    ))}
                    {e.highlights.length > 4 && (
                      <Tag type="cool-gray" size="sm">
                        +{e.highlights.length - 4} more
                      </Tag>
                    )}
                  </div>

                  <div
                    style={{
                      marginTop: "auto",
                      paddingTop: "0.75rem",
                      borderTop: "1px solid var(--cds-border-subtle-01)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: "0.5rem",
                    }}
                  >
                    <span
                      style={{
                        fontSize: "0.75rem",
                        color: "var(--cds-text-secondary)",
                        display: "flex",
                        alignItems: "center",
                        gap: "0.3rem",
                      }}
                    >
                      <Time size={14} />
                      {e.template.nodes.length} blocks
                    </span>
                    <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", marginLeft: "auto" }}>
                      <Button
                        size="sm"
                        kind="tertiary"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setDetail(e);
                        }}
                      >
                        Details
                      </Button>
                      <Button
                        size="sm"
                        renderIcon={ArrowRight}
                        disabled={loadingId === e.template.id}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          open(e.template.id);
                        }}
                      >
                        {loadingId === e.template.id ? "Opening" : "Use this"}
                      </Button>
                    </div>
                  </div>
                </div>
              </Tile>
            </div>
          ))}
        </div>

        {filtered.length === 0 && (
          <div style={{ maxWidth: "44rem", margin: "0 auto", paddingInline: "var(--flenq-gutter)" }}>
              <Tile style={{ textAlign: "center" }}>
                <Stack gap={4} style={{ alignItems: "center" }}>
                  <Automatic size={28} style={{ color: "var(--cds-text-secondary)" }} />
                  <Heading style={{ fontSize: "1.05rem" }}>Nothing matches that yet</Heading>
                  <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", margin: 0 }}>
                    Try a different search, or clear the filter and browse everything.
                  </p>
                  <Button
                    size="sm"
                    kind="tertiary"
                    onClick={() => {
                      setQuery("");
                      setCategory("all");
                    }}
                  >
                    Clear filters
                  </Button>
                </Stack>
              </Tile>
          </div>
        )}

        {loadingId && (
          <div style={{ maxWidth: "44rem", margin: "1.5rem auto 0", paddingInline: "var(--flenq-gutter)" }}>
              <InlineLoading description="Opening the canvas..." status="active" />
          </div>
        )}
      </Section>

      <Section style={{ paddingTop: 0, paddingBottom: "3.5rem" }}>
        <div style={{ maxWidth: "46rem", margin: "0 auto", paddingInline: "var(--flenq-gutter)", textAlign: "center" }}>
          <Stack gap={3} style={{ alignItems: "center" }}>
            <Heading style={{ fontSize: "clamp(1.25rem, 2.6vw, 1.7rem)", fontWeight: 800 }}>
              Thinking of an automation outside the box?
            </Heading>
            <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.98rem", lineHeight: 1.7, margin: 0 }}>
              Not every workflow fits a blueprint. Miiglu Studio builds custom automations, AI agents and the
              infrastructure around them for teams whose process the marketplace does not cover yet.
            </p>
            <Link href="https://miiglu.com/studio" target="_blank" rel="noreferrer" renderIcon={ArrowRight}>
              Start a custom build
            </Link>
          </Stack>
        </div>
      </Section>

      <Section style={{ background: "var(--cds-layer-01)", paddingTop: "3.5rem", paddingBottom: "3.5rem" }}>
        <CardRow>
          <div>
            <Stack gap={4}>
              <Automatic size={24} style={{ color: "var(--cds-interactive)" }} />
              <Heading style={{ fontSize: "1.05rem" }}>Real blocks, not pseudocode</Heading>
              <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6, margin: 0 }}>
                Triggers, AI, agents, chat, HTTP, databases, scripts and conditions. Every blueprint uses the same blocks you
                get on the canvas, so nothing is hidden or locked.
              </p>
            </Stack>
          </div>
          <div>
            <Stack gap={4}>
              <DataBase size={24} style={{ color: "var(--cds-interactive)" }} />
              <Heading style={{ fontSize: "1.05rem" }}>Yours after one click</Heading>
              <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6, margin: 0 }}>
                Opening a blueprint copies it into a new draft on your canvas. Rewire it, retune the prompts, swap the
                models, then deploy.
              </p>
            </Stack>
          </div>
          <div>
            <Stack gap={4}>
              <ArrowRight size={24} style={{ color: "var(--cds-interactive)" }} />
              <Heading style={{ fontSize: "1.05rem" }}>Run it before you trust it</Heading>
              <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6, margin: 0 }}>
                Test any block on its own, watch the live execution trace, and see exactly what each step received and
                returned before it ever reaches a customer.
              </p>
            </Stack>
          </div>
        </CardRow>
      </Section>

      <Modal
        open={detail !== null}
        modalLabel={detail?.template.business}
        modalHeading={detail?.template.name}
        primaryButtonText="Use this"
        secondaryButtonText="Close"
        onRequestClose={() => setDetail(null)}
        onRequestSubmit={() => {
          if (detail) open(detail.template.id);
        }}
      >
        {detail && (
          <div className="flenq-modal-body" style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
            <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, margin: 0, overflowWrap: "anywhere" }}>
              {detail.template.description}
            </p>

            <div style={{ display: "flex", gap: "1.75rem", flexWrap: "wrap" }}>
              <div>
                <div style={{ fontSize: "0.72rem", letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--cds-text-secondary)", marginBottom: "0.4rem" }}>
                  Size
                </div>
                <span style={{ fontSize: "0.92rem" }}>
                  {detail.template.nodes.length} blocks · {detail.template.edges.length} connections
                </span>
              </div>
              <div>
                <div style={{ fontSize: "0.72rem", letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--cds-text-secondary)", marginBottom: "0.4rem" }}>
                  Categories
                </div>
                <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                  {detail.categories.map((c) => (
                    <Tag key={c} type="gray" size="sm">
                      {CATEGORIES.find((x) => x.id === c)?.label}
                    </Tag>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <div style={{ fontSize: "0.72rem", letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--cds-text-secondary)", marginBottom: "0.5rem" }}>
                Blocks involved
              </div>
              <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                {detail.highlights.map((h) => (
                  <Tag key={h} type="blue" size="sm">
                    {h}
                  </Tag>
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontSize: "0.72rem", letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--cds-text-secondary)", marginBottom: "0.5rem" }}>
                What it does
              </div>
              <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.65, margin: 0, overflowWrap: "anywhere" }}>
                {detail.template.name} is a {detail.template.business.toLowerCase()} blueprint. Use it to open a copy on
                your canvas, hit Run to watch every block execute with a live trace, then edit the prompts, tools and data
                to match your own setup. Nothing is locked: it uses the same blocks you get on a blank canvas.
              </p>
            </div>
          </div>
        )}
      </Modal>
    </MarketingShell>
  );
}