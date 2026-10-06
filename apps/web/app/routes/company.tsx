import { Grid, Column, Section, Heading, Tile, Tag, Stack, ContainedList, ContainedListItem, Link } from "@carbon/react";
import { Flow, Apps, Microphone, Chat, Plug, Scale, Rocket, ArrowRight } from "@carbon/icons-react";
import { MarketingShell, PageHero, CtaBand, CardRow } from "~/components/marketing/MarketingShell";
import { Reveal } from "~/components/landing/Reveal";

export function meta() {
  return [
    { title: "About Flenq · The canvas and the runtime in one" },
    {
      name: "description",
      content:
        "Flenq is a visual canvas and a runtime in one product: build AI agents, chat assistants and automations out of real blocks, watch every step execute, and deploy in one click.",
    },
    { property: "og:title", content: "About Flenq" },
    { property: "og:description", content: "A visual canvas and a durable runtime in one product." },
  ];
}

const PILLARS = [
  {
    Icon: Flow,
    t: "Canvas and runtime, one product",
    d: "Most tools make you draw a diagram somewhere else and run the real thing somewhere else again. Flenq is both: the thing you build on is the thing that executes.",
  },
  {
    Icon: Apps,
    t: "Real blocks, honest primitives",
    d: "Triggers, agents, memory, scripts, databases, HTTP, conditions. If a step fails you see which block and why, instead of a spinner that never resolves.",
  },
  {
    Icon: Microphone,
    t: "Voice is a first-class way to build",
    d: "Open the headset tab and talk. The voice builder adds blocks, wires edges and sets properties on your canvas while you speak, narrating each change. Speech runs on built-in models, so there are no keys to chase.",
  },
  {
    Icon: Chat,
    t: "Meets people where they already are",
    d: "Web chat and Telegram from the same flow. Each conversation is an isolated instance with its own memory.",
  },
  {
    Icon: Plug,
    t: "Bring your own everything",
    d: "Your database, your APIs, your AI keys. Connected once, resolved securely at runtime, never hardcoded into a flow.",
  },
  {
    Icon: Scale,
    t: "Control without ceremony",
    d: "Pause, resume, terminate, roll back. Version snapshots and run history are part of the product, not an enterprise add-on.",
  },
];

const TIMELINE = [
  { when: "The idea", d: "Automation tooling split into diagram editors and separate runtimes, so the picture you shipped was never the thing that ran. Flenq started as an argument that they should be one product." },
  { when: "The canvas", d: "The first milestone was a visual editor where every block executes for real, with a live trace showing input, output, duration and error per step." },
  { when: "Durable flows", d: "Rebuilt the runtime so a flow can park between events, cost nothing while waiting, and resume after a deploy or a crash." },
  { when: "Agents and tools", d: "Added agents with real tool calls and per-conversation memory, so a deployed flow could serve thousands of people without them colliding." },
  { when: "Voice", d: "Shipped the voice builder: talk to shape the canvas, with the agent applying each change live and narrating what it did. Speech runs on built-in models, so there is nothing to configure." },
];

export default function Company() {
  return (
    <MarketingShell>
      <PageHero
        eyebrow="About"
        title="A canvas and a runtime in one product"
        body="Flenq exists because the tools around automation were lying to people. A diagram is not an implementation, a mock run is not a test, and a spinner is not a status. We build the editor and the runtime together so what you see is what runs."
      />

      <Section style={{ paddingTop: 0, paddingBottom: "4rem" }}>
        <CardRow>
          {PILLARS.map((p, i) => (
            <Reveal key={p.t} delay={(i % 3) * 70}>
                <Tile style={{ height: "100%" }}>
                  <Stack gap={4}>
                    <p.Icon size={24} style={{ color: "var(--cds-interactive)" }} />
                    <Heading style={{ fontSize: "1.05rem" }}>{p.t}</Heading>
                    <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.65, margin: 0 }}>{p.d}</p>
                  </Stack>
                </Tile>
            </Reveal>
          ))}
        </CardRow>
      </Section>

      <Section style={{ paddingTop: 0, paddingBottom: "4rem" }}>
        <CardRow>
          <Reveal>
            <div>
              <Stack gap={4}>
                <Tag type="blue" size="sm" style={{ width: "fit-content" }}>
                  Miiglu Labs
                </Tag>
                <Heading style={{ fontSize: "clamp(1.4rem, 3vw, 1.9rem)" }}>Built by Miiglu</Heading>
              </Stack>
            </div>
          </Reveal>
          <Reveal delay={80}>
            <div>
              <Stack gap={4}>
                <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.95rem", lineHeight: 1.7, margin: 0 }}>
                  Flenq is made by Miiglu Labs, the research arm of Miiglu, a software engineering firm that builds
                  infrastructure and products for teams that want to ship faster. The edge infrastructure Miiglu runs for
                  its own clients is the same infrastructure Flenq runs on.
                </p>
                <div style={{ display: "flex", gap: "1.25rem", flexWrap: "wrap" }}>
                  <Link href="https://miiglu.com" target="_blank" rel="noreferrer" renderIcon={ArrowRight}>
                    miiglu.com
                  </Link>
                  <Link href="https://labs.miiglu.com" target="_blank" rel="noreferrer" renderIcon={ArrowRight}>
                    labs.miiglu.com
                  </Link>
                </div>
              </Stack>
            </div>
          </Reveal>
        </CardRow>
      </Section>

      <Section style={{ background: "var(--cds-layer-01)", paddingTop: "4rem", paddingBottom: "4rem" }}>
        <CardRow>
          <div>
            <Reveal>
              <Heading style={{ fontSize: "clamp(1.4rem, 3vw, 1.9rem)", marginBottom: "2rem" }}>How it got here</Heading>
              <Stack gap={5}>
                {TIMELINE.map((t) => (
                  <div key={t.when} style={{ display: "flex", gap: "1rem", flexDirection: "column" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                      <span
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: "50%",
                          background: "var(--cds-interactive)",
                          flexShrink: 0,
                        }}
                      />
                      <Heading style={{ fontSize: "1rem" }}>{t.when}</Heading>
                    </div>
                    <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.92rem", lineHeight: 1.7, margin: 0, paddingLeft: "1.6rem" }}>
                      {t.d}
                    </p>
                  </div>
                ))}
              </Stack>
            </Reveal>
          </div>
          <div>
            <Reveal delay={120}>
              <Tile>
                <Stack gap={4}>
                  <Rocket size={24} style={{ color: "var(--cds-interactive)" }} />
                  <Heading style={{ fontSize: "1.05rem" }}>What we optimise for</Heading>
                  <ContainedList label="" size="sm">
                    <ContainedListItem>Honest state: no fake progress, no silent failures</ContainedListItem>
                    <ContainedListItem>Readable output: prompts and scripts you can inspect</ContainedListItem>
                    <ContainedListItem>Small surface: a few blocks that compose, not a hundred that overlap</ContainedListItem>
                    <ContainedListItem>Works on day one, still understandable in a year</ContainedListItem>
                  </ContainedList>
                  <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                    <Tag type="gray" size="sm">Durable runs</Tag>
                    <Tag type="gray" size="sm">Live traces</Tag>
                    <Tag type="gray" size="sm">Voice building</Tag>
                  </div>
                </Stack>
              </Tile>
            </Reveal>
          </div>
        </CardRow>
      </Section>

      <CtaBand title="Build something that runs" body="Start free, open a blueprint, and see where it breaks before your customers do." />
    </MarketingShell>
  );
}