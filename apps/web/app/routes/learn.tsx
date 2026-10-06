import { Section, Heading, Tile, Tag, Stack, ContainedList, ContainedListItem } from "@carbon/react";
import { Education, Code, Microphone, ChartLineData, DataBase, Rocket, PlayFilled, Book } from "@carbon/icons-react";
import { MarketingShell, PageHero, CtaBand, CardRow } from "~/components/marketing/MarketingShell";
import { Reveal } from "~/components/landing/Reveal";

export function meta() {
  return [
    { title: "Flenq Automation School · Learn Flenq" },
    {
      name: "description",
      content:
        "Flenq Automation School: short, practical lessons on building agents, chat bots and automations on the Flenq canvas, from your first block to a deployed flow.",
    },
    { property: "og:title", content: "Flenq Automation School" },
    { property: "og:description", content: "Learn Flenq by building flows that actually run." },
  ];
}

type Track = {
  Icon: typeof Education;
  level: "Start here" | "Intermediate" | "Advanced";
  title: string;
  lessons: string;
  blurb: string;
  status: "Available" | "Coming soon";
};

const TRACKS: Track[] = [
  {
    Icon: Education,
    level: "Start here",
    title: "Automation fundamentals",
    lessons: "6 lessons",
    blurb: "What a flow is, how blocks execute, how data moves between steps, and how to read a live trace.",
    status: "Available",
  },
  {
    Icon: Code,
    level: "Start here",
    title: "Your first Telegram bot",
    lessons: "5 lessons",
    blurb: "Trigger, agent, reply. Add memory, buttons and a database lookup, then deploy it and talk to it.",
    status: "Available",
  },
  {
    Icon: ChartLineData,
    level: "Intermediate",
    title: "Agents that use tools",
    lessons: "7 lessons",
    blurb: "Give a model real actions: HTTP calls, scripts, search and stored records, with guardrails on each tool.",
    status: "Available",
  },
  {
    Icon: Microphone,
    level: "Intermediate",
    title: "Building by voice",
    lessons: "4 lessons",
    blurb: "Run the voice builder, describe a flow out loud, correct it mid-sentence and save what you built.",
    status: "Coming soon",
  },
  {
    Icon: DataBase,
    level: "Intermediate",
    title: "Data, webhooks and schedules",
    lessons: "8 lessons",
    blurb: "Postgres and MySQL connections, inbound webhooks, cron triggers, retries and error handling.",
    status: "Coming soon",
  },
  {
    Icon: Rocket,
    level: "Advanced",
    title: "Running it in production",
    lessons: "6 lessons",
    blurb: "Versioning, rollback, rate limits, secrets hygiene and what to watch when real traffic arrives.",
    status: "Coming soon",
  },
];

const FORMATS = [
  {
    Icon: PlayFilled,
    t: "Guided lessons",
    d: "Short pages that explain one idea, show the blocks, and end with something you can run.",
    status: "Available" as const,
  },
  {
    Icon: Book,
    t: "Blueprint walkthroughs",
    d: "Every marketplace blueprint taken apart line by line: why each block exists and what to change.",
    status: "Available" as const,
  },
  {
    Icon: Education,
    t: "Video lessons",
    d: "Recorded builds from blank canvas to deployed flow, with the live trace on screen.",
    status: "Coming soon" as const,
  },
  {
    Icon: Code,
    t: "Certification",
    d: "A short practical exam: build a working flow from a brief and ship it.",
    status: "Coming soon" as const,
  },
];

export default function Learn() {
  return (
    <MarketingShell>
      <PageHero
        eyebrow="Learn"
        title="Flenq Automation School"
        body="Practical lessons for building things that run. Every lesson ends with a flow you can open on the canvas, run, and take apart. Start at the fundamentals, or jump straight to agents, bots and data."
      >
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          <Tag type="teal" size="lg">Free while in beta</Tag>
          <Tag type="gray" size="lg">No setup required</Tag>
          <Tag type="gray" size="lg">New lessons every month</Tag>
        </div>
      </PageHero>

      <Section style={{ paddingTop: "1rem", paddingBottom: "4rem" }}>
        <Reveal>
          <Heading style={{ textAlign: "center", marginBottom: "0.5rem", fontSize: "clamp(1.5rem, 3vw, 2rem)" }}>
            Curriculum tracks
          </Heading>
          <p style={{ textAlign: "center", color: "var(--cds-text-secondary)", marginBottom: "2.5rem" }}>
            Six tracks, each one a sequence of short lessons. Take them in order or pick what you need today.
          </p>
        </Reveal>
        <CardRow>
          {TRACKS.map((t, i) => (
            <Reveal key={t.title} delay={i * 80}>
              <Tile
                style={{
                  height: "100%",
                  background: t.status === "Coming soon" ? "var(--cds-layer-01)" : "var(--cds-layer-02)",
                }}
              >
                <Stack gap={4}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                    <t.Icon size={24} style={{ color: "var(--cds-interactive)" }} />
                    <Tag type={t.status === "Coming soon" ? "gray" : "teal"} size="sm">
                      {t.status}
                    </Tag>
                  </div>
                  <div>
                    <div style={{ fontSize: "0.72rem", letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--cds-text-secondary)" }}>
                      {t.level} · {t.lessons}
                    </div>
                    <Heading style={{ fontSize: "1.1rem", marginTop: "0.35rem" }}>{t.title}</Heading>
                  </div>
                  <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6, margin: 0 }}>{t.blurb}</p>
                </Stack>
              </Tile>
            </Reveal>
          ))}
        </CardRow>
      </Section>

      <Section style={{ background: "var(--cds-layer-01)", paddingTop: "4.5rem", paddingBottom: "4.5rem" }}>
        <Reveal>
          <Heading style={{ textAlign: "center", marginBottom: "0.5rem", fontSize: "clamp(1.5rem, 3vw, 2rem)" }}>
            How you will learn
          </Heading>
          <p style={{ textAlign: "center", color: "var(--cds-text-secondary)", marginBottom: "2.5rem" }}>
            Two formats are live today. Video lessons and certification are on the syllabus and coming soon.
          </p>
        </Reveal>
        <CardRow>
          {FORMATS.map((f, i) => (
            <Reveal key={f.t} delay={i * 80}>
              <Tile style={{ height: "100%" }}>
                <Stack gap={4}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                    <f.Icon size={24} style={{ color: "var(--cds-interactive)" }} />
                    <Tag type={f.status === "Coming soon" ? "gray" : "teal"} size="sm">
                      {f.status}
                    </Tag>
                  </div>
                  <Heading style={{ fontSize: "1.05rem" }}>{f.t}</Heading>
                  <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6, margin: 0 }}>{f.d}</p>
                </Stack>
              </Tile>
            </Reveal>
          ))}
        </CardRow>
      </Section>

      <Section style={{ paddingTop: "4.5rem", paddingBottom: "4.5rem" }}>
        <Reveal>
          <Heading style={{ textAlign: "center", marginBottom: "0.5rem", fontSize: "clamp(1.5rem, 3vw, 2rem)" }}>
            Coming soon to the school
          </Heading>
          <p style={{ textAlign: "center", color: "var(--cds-text-secondary)", marginBottom: "2.5rem" }}>
            Not written yet, but already on the schedule. Each one lands as a finished lesson, not a stub.
          </p>
        </Reveal>
        <div style={{ maxWidth: "50rem", margin: "0 auto", paddingInline: "var(--flenq-gutter)" }}>
          <Reveal>
            <ContainedList label="">
              <ContainedListItem>
                <strong style={{ display: "block" }}>Voice builder track</strong>
                <span style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem" }}>
                  Building a flow end to end by talking, and how to correct the canvas mid-sentence.
                </span>
              </ContainedListItem>
              <ContainedListItem>
                <strong style={{ display: "block" }}>Data and integrations track</strong>
                <span style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem" }}>
                  Postgres, MySQL, webhooks, schedules and the failure modes you will actually hit.
                </span>
              </ContainedListItem>
              <ContainedListItem>
                <strong style={{ display: "block" }}>Production track</strong>
                <span style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem" }}>
                  Versioning, rollback, secrets hygiene and what to watch when real traffic arrives.
                </span>
              </ContainedListItem>
              <ContainedListItem>
                <strong style={{ display: "block" }}>Video lessons and certification</strong>
                <span style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem" }}>
                  Recorded builds with the live trace on screen, plus a practical exam.
                </span>
              </ContainedListItem>
            </ContainedList>
          </Reveal>
        </div>
      </Section>

      <CtaBand
        title="Learn it by building it"
        body="Open the canvas and run your first flow while the lessons catch up."
      />
    </MarketingShell>
  );
}
