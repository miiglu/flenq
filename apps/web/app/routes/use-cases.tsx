import { Grid, Column, Section, Heading, Tile, Tag, Stack, ContainedList, ContainedListItem, Link as CarbonLink } from "@carbon/react";
import { Education, Money, Enterprise, Code, Microphone } from "@carbon/icons-react";
import { MarketingShell, PageHero, CtaBand } from "~/components/marketing/MarketingShell";
import { Reveal } from "~/components/landing/Reveal";

export function meta() {
  return [
    { title: "Flenq use cases · What people actually build" },
    {
      name: "description",
      content:
        "Real Flenq use cases: Telegram support bots, building by voice, research pipelines, sales follow-ups, ecommerce ops and internal automation, with the blocks each one uses.",
    },
    { property: "og:title", content: "Flenq use cases" },
    { property: "og:description", content: "What people actually build on Flenq, block by block." },
  ];
}

type UseCase = {
  Icon: typeof Education;
  accent: string;
  persona: string;
  headline: string;
  problem: string;
  solution: string;
  blocks: string[];
  proof: string;
  outcomes: string[];
};

const CASES: UseCase[] = [
  {
    Icon: Money,
    accent: "#0ea5e9",
    persona: "Customer support",
    headline: "A support desk that never loses a conversation",
    problem:
      "Support questions arrive in Telegram while your team sleeps. Whoever answers first has the context; everyone else is guessing from scrollback.",
    solution:
      "A trigger catches every inbound message and hands it to an agent with per-session memory. The agent looks up the customer in your database, answers from your docs, and escalates with a summary when it is not confident. Buttons on the reply let the customer escalate or resolve without typing.",
    blocks: ["Telegram trigger", "Agent with memory", "Data store lookup", "Condition split", "Inline keyboard"],
    proof: "Each conversation is an isolated instance, so two people messaging at once never see each other's context.",
    outcomes: ["First response in seconds", "Escalations arrive pre-summarised", "Every reply is searchable later"],
  },
  {
    Icon: Microphone,
    accent: "#14b8a6",
    persona: "Voice",
    headline: "Building a flow at the speed you talk",
    problem:
      "The flow is clear in your head but slow on a canvas: dragging blocks, rewiring edges, typing prompts into tiny fields. The bottleneck is typing, not thinking.",
    solution:
      "Open the headset tab in the editor and describe the flow out loud. The voice builder adds the blocks, wires them together, sets the properties you asked for, and tells you what it changed while it works. You keep the keyboard free to correct anything mid-sentence.",
    blocks: ["Voice builder", "Agent with graph tools", "Live canvas edits", "Undo"],
    proof: "Every edit it makes goes through the same validation as your own, so it cannot author a graph the canvas would reject.",
    outcomes: ["First draft in one pass", "No clicking while you think", "Undo works the same either way"],
  },
  {
    Icon: Code,
    accent: "#f59e0b",
    persona: "Research",
    headline: "A research pipeline that cites its sources",
    problem:
      "Summarising ten articles by hand is slow. Letting a model answer from memory is worse: you cannot tell which claims came from where.",
    solution:
      "A scheduled trigger fires a web search, the agent reads the results, writes a summary that keeps its citations, and the output lands in your database with the source URLs attached to every claim.",
    blocks: ["Schedule trigger", "Web search", "AI summariser", "Data store write"],
    proof: "The live trace shows the exact search results the model read, so you can audit any claim back to its source.",
    outcomes: ["Digests on a schedule", "Every claim traceable", "Search cost stays bounded"],
  },
  {
    Icon: Enterprise,
    accent: "#8b5cf6",
    persona: "Sales",
    headline: "Lead follow-up that never forgets a deal",
    problem:
      "Leads go cold because nobody logged the call. The CRM is right, but the follow-up depends on who remembered.",
    solution:
      "A webhook captures the form submission, a script qualifies it, the agent drafts a personal reply, and a scheduled sweep chases anything still open after three days. Every step writes back to your CRM.",
    blocks: ["Webhook trigger", "Custom script", "Agent drafting", "Schedule sweep", "CRM write"],
    proof: "Qualification logic is a script block you can read, not a prompt you have to trust.",
    outcomes: ["No lead older than three days", "Replies drafted, not guessed", "CRM always current"],
  },
  {
    Icon: Money,
    accent: "#ec4899",
    persona: "Commerce",
    headline: "Order operations that reconcile themselves",
    problem:
      "Orders land in a spreadsheet, refunds land in your inbox, and stock levels live somewhere else. Reconcile by hand every Friday.",
    solution:
      "Webhooks from your store trigger a flow that normalises the payload, updates your database, and posts a confirmation to the customer. A daily job reconciles anything the webhooks missed.",
    blocks: ["Webhook trigger", "HTTP calls", "Data store upsert", "Daily schedule", "Customer notification"],
    proof: "Every upsert is idempotent, so a retried webhook cannot double-charge or double-ship.",
    outcomes: ["Orders reconciled daily", "Refunds tracked end to end", "Stock counts stay honest"],
  },
  {
    Icon: Code,
    accent: "#0ea5e9",
    persona: "Engineering",
    headline: "Internal automation without a server to babysit",
    problem:
      "A cron job needs a VM, the deploy key lives in someone's shell history, and when it fails at 3am nobody sees the log.",
    solution:
      "Webhooks and schedules live next to your business logic on one canvas. Secrets resolve at runtime from the vault, retries have backoff, and failures show the exact error on the block that broke.",
    blocks: ["Schedule and webhook triggers", "HTTP and script blocks", "Vault-backed secrets", "Retry with backoff"],
    proof: "Flows park between events and cost nothing while waiting, so a minute-level schedule is not a minute-level bill.",
    outcomes: ["No VM to maintain", "Errors name the block", "Retries with real backoff"],
  },
];

export default function UseCases() {
  return (
    <MarketingShell>
      <PageHero
        eyebrow="Use cases"
        title="What people actually build on Flenq"
        body="Not aspirational diagrams. Each of these is a working pattern: the problem it solves, the blocks it needs, and the part that usually breaks in other tools."
      />

      <Section style={{ paddingTop: 0, paddingBottom: "4rem" }}>
        <Grid>
          {CASES.map((c, i) => (
            <Column key={c.headline} sm={4} md={8} lg={16}>
              <Reveal delay={(i % 2) * 80}>
                <Tile style={{ borderTop: `3px solid ${c.accent}`, marginBottom: "1rem" }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                      <span
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          width: 40,
                          height: 40,
                          borderRadius: "50%",
                          border: `1px solid ${c.accent}`,
                          color: c.accent,
                          flexShrink: 0,
                        }}
                      >
                        <c.Icon size={20} />
                      </span>
                      <div>
                        <Tag type="gray" size="sm">
                          {c.persona}
                        </Tag>
                        <Heading style={{ fontSize: "1.25rem", marginTop: "0.25rem" }}>{c.headline}</Heading>
                      </div>
                    </div>

                    <Grid>
                      <Column sm={4} md={4} lg={8}>
                        <Stack gap={4}>
                          <div>
                            <p style={{ fontSize: "0.75rem", letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--cds-text-secondary)", marginBottom: "0.35rem" }}>
                              The problem
                            </p>
                            <p style={{ fontSize: "0.92rem", lineHeight: 1.65, margin: 0, color: "var(--cds-text-secondary)" }}>
                              {c.problem}
                            </p>
                          </div>
                          <div>
                            <p style={{ fontSize: "0.75rem", letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--cds-text-secondary)", marginBottom: "0.35rem" }}>
                              How Flenq solves it
                            </p>
                            <p style={{ fontSize: "0.92rem", lineHeight: 1.65, margin: 0 }}>{c.solution}</p>
                          </div>
                        </Stack>
                      </Column>
                      <Column sm={4} md={4} lg={8}>
                        <Stack gap={4}>
                          <div>
                            <p style={{ fontSize: "0.75rem", letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--cds-text-secondary)", marginBottom: "0.5rem" }}>
                              Blocks used
                            </p>
                            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                              {c.blocks.map((b) => (
                                <Tag key={b} type="blue" size="sm">
                                  {b}
                                </Tag>
                              ))}
                            </div>
                          </div>
                          <ContainedList label="" size="sm" kind="disclosed">
                            {c.outcomes.map((o) => (
                              <ContainedListItem key={o}>{o}</ContainedListItem>
                            ))}
                          </ContainedList>
                          <p style={{ fontSize: "0.85rem", lineHeight: 1.6, margin: 0, color: "var(--cds-text-secondary)", borderLeft: `2px solid ${c.accent}`, paddingLeft: "0.75rem" }}>
                            {c.proof}
                          </p>
                        </Stack>
                      </Column>
                    </Grid>
                  </div>
                </Tile>
              </Reveal>
            </Column>
          ))}
        </Grid>
      </Section>

      <Section style={{ background: "var(--cds-layer-01)", paddingTop: "4rem", paddingBottom: "4rem" }}>
        <div style={{ maxWidth: "50rem", margin: "0 auto", paddingInline: "var(--flenq-gutter)" }}>
            <Reveal>
              <Heading style={{ fontSize: "clamp(1.5rem, 3vw, 2rem)", marginBottom: "0.75rem" }}>
                Rather than build one from scratch?
              </Heading>
              <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, fontSize: "1rem", marginBottom: "1.5rem" }}>
                Several of these patterns already exist as blueprints in the marketplace. Open one on the canvas, hit Run to
                watch it work, then adapt it.
              </p>
              <CarbonLink href="/marketplace">Browse the marketplace</CarbonLink>
            </Reveal>
        </div>
      </Section>

      <CtaBand title="Pick a pattern, make it yours" body="Start from a working flow today, or wire the blocks yourself on a blank canvas." />
    </MarketingShell>
  );
}