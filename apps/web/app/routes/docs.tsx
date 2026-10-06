import { useState } from "react";
import { Grid, Column, Section, Heading, Tile, Tag, Stack, ContainedList, ContainedListItem, CodeSnippet, Tabs, TabList, Tab, TabPanels, TabPanel } from "@carbon/react";
import { MarketingShell, PageHero, CtaBand } from "~/components/marketing/MarketingShell";
import { Reveal } from "~/components/landing/Reveal";

export function meta() {
  return [
    { title: "Flenq docs · Build, run and ship agent flows" },
    {
      name: "description",
      content:
        "Flenq documentation: how blocks and bindings work, triggers, agents and memory, the voice builder, secrets, testing and deployment.",
    },
    { property: "og:title", content: "Flenq documentation" },
    { property: "og:description", content: "How Flenq flows actually execute." },
  ];
}

const SECTIONS = [
  { id: "canvas", t: "The canvas", d: "Blocks, edges and why the shape of the graph matters." },
  { id: "bindings", t: "Bindings", d: "The {{ step.x.y }} syntax and typed value resolution." },
  { id: "triggers", t: "Triggers", d: "How flows park between events and wake on the right one." },
  { id: "agents", t: "Agents & memory", d: "Tools, per-conversation memory and step limits." },
  { id: "voice", t: "Voice", d: "Building a flow by talking to the voice builder." },
  { id: "secrets", t: "Secrets", d: "Vault-backed credentials resolved at runtime." },
  { id: "testing", t: "Testing", d: "Testing one block vs the whole flow." },
  { id: "deploy", t: "Deployment", d: "One click, then pause, resume or roll back." },
];

const BINDING_SNIPPET = `// A binding is a value, not a string.
{
  type: "data_store",
  data: {
    config: {
      operation: "insert",
      table: "leads",
      values: {
        // exact binding → the real value, typed
        budget_tier: "{{ step.n_ag1.tier }}",
        // embedded binding → interpolated into a string
        summary: "New {{ step.n_ag1.name }} from {{ step.n_wait1.message.session_id }}",
      },
    },
  },
}`;

const FLOW_SNIPPET = `telegram_input  →  ai (draft)      →  run_code (validate) → switch
                                                                     ├─ poll → telegram_output (poll)
                                                                     └─ default → telegram_output (text)
`;

export default function Docs() {
  const [tab, setTab] = useState(0);

  return (
    <MarketingShell>
      <PageHero
        eyebrow="Documentation"
        title="How Flenq flows actually execute"
        body="Short, honest reference for the concepts that matter: how a run moves through blocks, how values pass between them, and what happens while a flow is waiting."
      />

      <Section style={{ paddingTop: 0, paddingBottom: "3rem" }}>
        <Grid>
          <Column sm={4} md={8} lg={3}>
            <Stack gap={2}>
              {SECTIONS.map((s, i) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setTab(i)}
                  aria-current={tab === i}
                  style={{
                    textAlign: "left",
                    border: "1px solid var(--cds-border-subtle-01)",
                    borderLeft: tab === i ? "3px solid var(--cds-interactive)" : "1px solid var(--cds-border-subtle-01)",
                    background: tab === i ? "var(--cds-layer-02)" : "var(--cds-layer-01)",
                    borderRadius: 6,
                    padding: "0.7rem 0.85rem",
                    cursor: "pointer",
                    color: "var(--cds-text-primary)",
                  }}
                >
                  <div style={{ fontSize: "0.9rem", fontWeight: 600 }}>{s.t}</div>
                  <div style={{ fontSize: "0.78rem", color: "var(--cds-text-secondary)", marginTop: "0.15rem" }}>{s.d}</div>
                </button>
              ))}
            </Stack>
          </Column>

          <Column sm={4} md={8} lg={13}>
            <Tile>
              <Tabs selectedIndex={tab} onChange={(e) => setTab(e.selectedIndex ?? 0)}>
                <TabList aria-label="Documentation sections">
                  {SECTIONS.map((s) => (
                    <Tab key={s.id}>{s.t}</Tab>
                  ))}
                </TabList>
                <TabPanels>
                  <TabPanel>
                    <Stack gap={5}>
                      <Heading style={{ fontSize: "1.35rem" }}>The canvas is the execution plan</Heading>
                      <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, margin: 0 }}>
                        A flow is a directed graph of blocks. Execution starts at a trigger and walks the edges, one block
                        at a time. Each block receives the outputs of the blocks before it, does its work, and hands its own
                        output forward. Nothing runs speculatively: if a block fails, the run stops there and the error
                        appears on that block.
                      </p>
                      <CodeSnippet type="multi">{FLOW_SNIPPET}</CodeSnippet>
                      <ContainedList label="" size="sm">
                        <ContainedListItem>Edges out of a switch or condition carry the outcome, so branching is explicit</ContainedListItem>
                        <ContainedListItem>A run is durable: it resumes after a deploy, a crash, or a long wait</ContainedListItem>
                        <ContainedListItem>Every block records input, output, duration and error in the run trace</ContainedListItem>
                      </ContainedList>
                    </Stack>
                  </TabPanel>

                  <TabPanel>
                    <Stack gap={5}>
                      <Heading style={{ fontSize: "1.35rem" }}>Bindings pass values, not text</Heading>
                      <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, margin: 0 }}>
                        Any config value can be a binding. When the whole value is a single binding, the real value is
                        passed through with its type intact, so an array stays an array and a boolean stays a boolean. When
                        a binding is embedded in a longer string, it is interpolated as text. Bindings resolve inside
                        nested objects too, so structured fields like a poll's options work.
                      </p>
                      <CodeSnippet type="multi">{BINDING_SNIPPET}</CodeSnippet>
                      <ContainedList label="" size="sm">
                        <ContainedListItem>step.x.y reads a field from an earlier block's output</ContainedListItem>
                        <ContainedListItem>globals.* reads run context such as the run id and session</ContainedListItem>
                        <ContainedListItem>secret:name resolves a vault credential at runtime, never at save time</ContainedListItem>
                      </ContainedList>
                    </Stack>
                  </TabPanel>

                  <TabPanel>
                    <Stack gap={5}>
                      <Heading style={{ fontSize: "1.35rem" }}>Waiting is the normal state</Heading>
                      <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, margin: 0 }}>
                        Most flows spend their life waiting. A Listen block parks the run, the infrastructure goes cold, and
                        the event wakes it up and hands you the payload. Scoping what wakes a run is the difference between
                        a useful flow and one that fires on everything.
                      </p>
                      <ContainedList label="" size="sm">
                        <ContainedListItem>Listen for narrows by event kind: a message, a button tap, a poll vote, a webhook</ContainedListItem>
                        <ContainedListItem>Channel narrows to web chat or Telegram</ContainedListItem>
                        <ContainedListItem>Conditions filter on the payload before the run continues</ContainedListItem>
                        <ContainedListItem>Hold overrides how long the flow waits before re-checking, default 24 hours</ContainedListItem>
                      </ContainedList>
                    </Stack>
                  </TabPanel>

                  <TabPanel>
                    <Stack gap={5}>
                      <Heading style={{ fontSize: "1.35rem" }}>Agents reason, then act</Heading>
                      <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, margin: 0 }}>
                        An agent block runs a loop: the model decides on a next step, calls a tool if it needs one, reads
                        the result, and repeats until it answers or hits the step limit. The tools are your other blocks,
                        so the agent can read your database, call an API, or hand off to a script.
                      </p>
                      <ContainedList label="" size="sm">
                        <ContainedListItem>Per-conversation memory keeps thousands of parallel chats isolated</ContainedListItem>
                        <ContainedListItem>Max steps bounds the loop so a confused model cannot spin</ContainedListItem>
                        <ContainedListItem>Model choice is yours: platform models or your own key</ContainedListItem>
                      </ContainedList>
                    </Stack>
                  </TabPanel>

                  <TabPanel>
                    <Stack gap={5}>
                      <Heading style={{ fontSize: "1.35rem" }}>Build it by talking</Heading>
                      <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, margin: 0 }}>
                        The <strong>voice builder</strong> is a live session inside the editor: you talk, and the agent
                        adds blocks, wires edges and sets properties on the canvas while narrating what it changed. It
                        edits the canvas you are building, not a deployed surface your customers call. Speech recognition
                        and replies run on built-in models, so there are no keys to configure.
                      </p>
                      <ContainedList label="" size="sm">
                        <ContainedListItem>Say "add a webhook named Orders" and the block appears with a sensible config</ContainedListItem>
                        <ContainedListItem>Ask it to test a node, run the flow, undo, or save</ContainedListItem>
                        <ContainedListItem>Agent edits go through the same validation as manual edits</ContainedListItem>
                        <ContainedListItem>Text drives the same agent, so you can switch mid-thought</ContainedListItem>
                      </ContainedList>
                    </Stack>
                  </TabPanel>

                  <TabPanel>
                    <Stack gap={5}>
                      <Heading style={{ fontSize: "1.35rem" }}>Credentials never enter the flow</Heading>
                      <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, margin: 0 }}>
                        Secrets live in the vault and are referenced by name. A flow stores the reference, not the value, and
                        the value is resolved at runtime for the user who owns the flow. A flow that gets shared does not
                        leak the credentials behind it.
                      </p>
                      <ContainedList label="" size="sm">
                        <ContainedListItem>Reference a secret with secret:name or {"{{ secret.name }}"}</ContainedListItem>
                        <ContainedListItem>Dedicated per-flow vaults are selected automatically in the editor</ContainedListItem>
                        <ContainedListItem>Resolution happens at execution, so rotating a key needs no redeploy</ContainedListItem>
                      </ContainedList>
                    </Stack>
                  </TabPanel>

                  <TabPanel>
                    <Stack gap={5}>
                      <Heading style={{ fontSize: "1.35rem" }}>Test narrow, then test wide</Heading>
                      <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, margin: 0 }}>
                        Testing a single block runs just that step with whatever the previous blocks produced, so you can
                        iterate on a prompt or a script in seconds. Testing the whole flow runs it end to end and gives you
                        the full trace: which path was taken, what each block returned, and where it failed.
                      </p>
                      <ContainedList label="" size="sm">
                        <ContainedListItem>Declared outputs make live values bindable downstream</ContainedListItem>
                        <ContainedListItem>Retries with backoff handle flaky third-party APIs</ContainedListItem>
                        <ContainedListItem>Test mode never leaves a deployed trigger armed</ContainedListItem>
                      </ContainedList>
                    </Stack>
                  </TabPanel>

                  <TabPanel>
                    <Stack gap={5}>
                      <Heading style={{ fontSize: "1.35rem" }}>Deploy once, control it forever</Heading>
                      <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, margin: 0 }}>
                        Deploying arms the triggers and starts serving. From the dashboard you can pause, resume,
                        deactivate or terminate any flow, restore an earlier version, and see the full run history including
                        every error.
                      </p>
                      <ContainedList label="" size="sm">
                        <ContainedListItem>One flow, many sessions: each chat or call gets an isolated instance</ContainedListItem>
                        <ContainedListItem>Versions snapshot the graph so a rollback is one click</ContainedListItem>
                        <ContainedListItem>Flows parked between events cost nothing</ContainedListItem>
                      </ContainedList>
                    </Stack>
                  </TabPanel>
                </TabPanels>
              </Tabs>
            </Tile>
          </Column>
        </Grid>
      </Section>

      <Section style={{ background: "var(--cds-layer-01)", paddingTop: "4rem", paddingBottom: "4rem" }}>
        <div style={{ maxWidth: "50rem", margin: "0 auto", paddingInline: "var(--flenq-gutter)" }}>
            <Reveal>
              <Stack gap={5}>
                <Heading style={{ textAlign: "center", fontSize: "clamp(1.4rem, 3vw, 1.9rem)" }}>
                  Reading is easier than building
                </Heading>
                <p style={{ textAlign: "center", color: "var(--cds-text-secondary)", lineHeight: 1.7, margin: 0 }}>
                  Start from a blueprint that already solves a real problem, then read its blocks to see how it is put
                  together. Every blueprint is a real flow, so Run works immediately.
                </p>
                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", justifyContent: "center" }}>
                  <Tag type="gray" size="lg">Real blocks</Tag>
                  <Tag type="gray" size="lg">Live traces</Tag>
                  <Tag type="gray" size="lg">Yours to edit</Tag>
                </div>
              </Stack>
            </Reveal>
        </div>
      </Section>

      <CtaBand title="Read less. Run something." body="Open the editor and watch a flow execute block by block." />
    </MarketingShell>
  );
}