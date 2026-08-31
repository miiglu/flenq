import { useNavigate } from "react-router";
import {
  Theme,
  Header,
  HeaderName,
  HeaderNavigation,
  HeaderMenuItem,
  HeaderGlobalBar,
  HeaderGlobalAction,
  Grid,
  Column,
  Section,
  Heading,
  Stack,
  Button,
  Tile,
  ClickableTile,
  ExpandableTile,
  AspectRatio,
  Tag,
  ContainedList,
  ContainedListItem,
  Accordion,
  AccordionItem,
  ProgressIndicator,
  ProgressStep,
  Link,
} from "@carbon/react";
import {
  ArrowRight,
  Flow,
  Chip,
  DataBase,
  Plug,
  Calendar,
  Send,
  AiGenerate,
  Checkmark,
  Sun,
  Moon,
  UserAvatar,
  GroupSecurity,
  Scale,
  Rocket,
  Quotes,
  Image,
} from "@carbon/icons-react";
import { Reveal } from "~/components/landing/Reveal";
import { isAuthenticated } from "~/lib/auth";
import { useAppTheme } from "~/lib/theme";

export function meta() {
  return [{ title: "Flenq — Visual automation that actually runs" }];
}

// ── Brand image placeholder (swap for real brand imagery later) ────────────
function BrandImage({ ratio = "16x9", label = "Brand image" }: { ratio?: string; label?: string }) {
  return (
    <AspectRatio ratio={ratio as never}>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "0.5rem",
          height: "100%",
          background: "var(--cds-layer-02)",
          border: "1px dashed var(--cds-border-subtle-01)",
          borderRadius: 8,
          color: "var(--cds-text-secondary)",
          fontSize: "0.75rem",
          boxSizing: "border-box",
        }}
      >
        <Image size={20} />
        <span>{label}</span>
      </div>
    </AspectRatio>
  );
}

// ── Use-case personas ─────────────────────────────────────────────────────
const USE_CASES = [
  {
    Icon: Send,
    accent: "#14b8a6",
    persona: "Support teams",
    headline: "Answer every message, in seconds",
    desc: "A webhook fires, the AI reasons with your knowledge base, and a reply lands in chat — while the trace shows every step, so nothing is a black box.",
    flow: ["webhook", "ai", "chat_output"],
  },
  {
    Icon: DataBase,
    accent: "#0ea5e9",
    persona: "Ops teams",
    headline: "Watch your data change, act on it",
    desc: "Poll Postgres or watch platform records. When a row changes, the flow wakes, updates your CRM, and notifies the right people — no cron scripts.",
    flow: ["trigger_data_change", "http_request", "chat_output"],
  },
  {
    Icon: Chip,
    accent: "#8b5cf6",
    persona: "Product teams",
    headline: "Ship agents with tools, not just chat",
    desc: "The agent block calls your callable functions as tools — look up orders, book slots, escalate — inside a loop you can inspect and approve.",
    flow: ["trigger_http_webhook", "agent", "chat_output"],
  },
];

// ── Testimonials ──────────────────────────────────────────────────────────
const TESTIMONIALS = [
  {
    quote: "We replaced three cron scripts and a Zapier bill with one flow we can actually see running.",
    name: "Customer name",
    role: "Head of Ops · placeholder",
  },
  {
    quote: "The live node trace is the feature. When an automation misbehaves, we open the run and see exactly which block failed.",
    name: "Customer name",
    role: "Platform engineer · placeholder",
  },
  {
    quote: "Deploying a chat agent that serves 40 sessions in parallel, each with its own memory, took one afternoon.",
    name: "Customer name",
    role: "Founder · placeholder",
  },
];

export default function Landing() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useAppTheme();
  const authed = isAuthenticated();
  const primaryCta = () => navigate(authed ? "/dashboard" : "/login");

  return (
    <Theme theme={theme}>
      <Header aria-label="Flenq">
        <HeaderName href="/" prefix="Miiglu">
          Flenq
        </HeaderName>
        <HeaderNavigation aria-label="Main">
          <HeaderMenuItem href="#features">Features</HeaderMenuItem>
          <HeaderMenuItem href="#use-cases">Use cases</HeaderMenuItem>
          <HeaderMenuItem href="#how">How it works</HeaderMenuItem>
          <HeaderMenuItem href="#faq">FAQ</HeaderMenuItem>
        </HeaderNavigation>
        <HeaderGlobalBar>
          <HeaderGlobalAction aria-label="Toggle theme" tooltipAlignment="end" onClick={toggleTheme}>
            {theme === "white" ? <Moon size={20} /> : <Sun size={20} />}
          </HeaderGlobalAction>
          <Button size="sm" kind="tertiary" renderIcon={UserAvatar} onClick={() => navigate("/login")} style={{ marginRight: "0.5rem" }}>
            {authed ? "Dashboard" : "Sign in"}
          </Button>
        </HeaderGlobalBar>
      </Header>

      {/* ── 1 · Hero ─────────────────────────────────────────────────────── */}
      <Section style={{ paddingTop: "6rem" }}>
        <Grid>
          <Column sm={4} md={4} lg={6} style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: "1.5rem" }}>
            <Reveal>
              <Tag type="teal" size="sm">
                v0.1 · staging
              </Tag>
            </Reveal>
            <Reveal delay={80}>
              <Heading style={{ fontSize: "clamp(2.2rem, 4.5vw, 3.5rem)", fontWeight: 800, lineHeight: 1.08 }}>
                Automations you can <span style={{ color: "var(--cds-interactive)" }}>see</span> running.
              </Heading>
            </Reveal>
            <Reveal delay={160}>
              <p style={{ fontSize: "1.1rem", color: "var(--cds-text-secondary)", maxWidth: 520, lineHeight: 1.65, margin: 0 }}>
                Flenq is the visual automation platform where every block executes for real — live per-node traces, durable
                triggers that wait, and one-click deploy on Cloudflare's runtime. Build it, watch it, ship it.
              </p>
            </Reveal>
            <Reveal delay={240}>
              <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
                <Button size="lg" renderIcon={ArrowRight} onClick={primaryCta}>
                  {authed ? "Go to dashboard" : "Start building free"}
                </Button>
                <Button size="lg" kind="secondary" onClick={() => navigate("/editor")}>
                  Open the editor
                </Button>
              </div>
            </Reveal>
          </Column>
          <Column sm={4} md={4} lg={6}>
            <Reveal delay={200}>
              <BrandImage ratio="16x9" label="Product screenshot — the editor with a live execution trace" />
            </Reveal>
          </Column>
        </Grid>
      </Section>

      {/* ── 2 · Social proof / logo strip ────────────────────────────────── */}
      <Section>
        <Reveal>
          <p style={{ textAlign: "center", fontSize: "0.8rem", letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--cds-text-secondary)", margin: "0 0 1.5rem" }}>
            Built for teams who need to trust their automations
          </p>
        </Reveal>
        <Grid>
          {[0, 1, 2, 3, 4].map((i) => (
            <Column key={i} sm={2} md={4} lg={4}>
              <Reveal delay={i * 60}>
                <BrandImage ratio="16x9" label={`Customer logo ${i + 1}`} />
              </Reveal>
            </Column>
          ))}
        </Grid>
      </Section>

      {/* ── 3 · Use cases (personas) ─────────────────────────────────────── */}
      <Section id="use-cases" style={{ background: "var(--cds-layer-01)" }}>
        <Reveal>
          <Heading style={{ textAlign: "center", marginBottom: "0.5rem" }}>One canvas. Every team's automation.</Heading>
          <p style={{ textAlign: "center", color: "var(--cds-text-secondary)", marginBottom: "2.5rem" }}>
            Whatever triggers the work, Flenq gives you a flow you can follow.
          </p>
        </Reveal>
        <Grid>
          {USE_CASES.map((u, i) => (
            <Column key={u.persona} sm={4} md={4} lg={4}>
              <Reveal delay={i * 100}>
                <ClickableTile onClick={() => navigate("/editor")} style={{ height: "100%" }}>
                  <Stack gap={5}>
                    <span
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: 44,
                        height: 44,
                        borderRadius: "50%",
                        border: `1px solid ${u.accent}`,
                        color: u.accent,
                        background: "transparent",
                      }}
                    >
                      <u.Icon size={20} />
                    </span>
                    <div>
                      <Tag type="teal" size="sm" style={{ marginBottom: "0.5rem" }}>
                        {u.persona}
                      </Tag>
                      <Heading style={{ fontSize: "1.15rem", marginBottom: "0.5rem" }}>{u.headline}</Heading>
                      <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.6, fontSize: "0.9rem" }}>{u.desc}</p>
                    </div>
                    <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                      {u.flow.map((f) => (
                        <Tag key={f} type="blue" size="sm">
                          {f}
                        </Tag>
                      ))}
                    </div>
                  </Stack>
                </ClickableTile>
              </Reveal>
            </Column>
          ))}
        </Grid>
      </Section>

      {/* ── 4 · Feature alternates ───────────────────────────────────────── */}
      <Section id="features" style={{ paddingTop: "4rem", paddingBottom: "4rem" }}>
        <Grid>
          {/* A */}
          <Column sm={4} md={4} lg={7} style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <Reveal>
              <Stack gap={5}>
                <Tag type="teal" size="sm">Live execution trace</Tag>
                <Heading style={{ fontSize: "1.75rem" }}>Watch every block run, in real time.</Heading>
                <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, fontSize: "1rem" }}>
                  Hit Run and the canvas narrates the flow: each node pulses while it executes, then gets a green check or a
                  red cross. The edge animates along the real path taken — branches, turns, everything. Click any node to
                  inspect its output, error and duration in the run console.
                </p>
                <ContainedList label="" kind="disclosed">
                  <ContainedListItem>Sequential per-node status: running → success / error</ContainedListItem>
                  <ContainedListItem>Edge animation follows the actual branch taken</ContainedListItem>
                  <ContainedListItem>SSE-streamed journals — no polling, no waiting</ContainedListItem>
                </ContainedList>
              </Stack>
            </Reveal>
          </Column>
          <Column sm={4} md={4} lg={9} style={{ display: "flex", alignItems: "center" }}>
            <Reveal delay={120}>
              <BrandImage ratio="16x9" label="Live trace screenshot — nodes lighting up" />
            </Reveal>
          </Column>
        </Grid>

        <Grid style={{ marginTop: "4rem" }}>
          {/* B (visual left, copy right) */}
          <Column sm={4} md={4} lg={9} style={{ display: "flex", alignItems: "center" }}>
            <Reveal delay={120}>
              <BrandImage ratio="16x9" label="Triggers screenshot — webhook, cron and poll wiring" />
            </Reveal>
          </Column>
          <Column sm={4} md={4} lg={7} style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <Reveal>
              <Stack gap={5}>
                <Tag type="blue" size="sm">Durable triggers</Tag>
                <Heading style={{ fontSize: "1.75rem" }}>Flows that wait. Then wake on the event.</Heading>
                <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, fontSize: "1rem" }}>
                  Webhooks, cron schedules, database polls, platform data changes — every trigger parks your flow at a wait
                  point and resumes it when the event arrives. No polling loops, no missed events, no zombie instances:
                  one live instance per flow, or per chat session.
                </p>
                <ContainedList label="" kind="disclosed">
                  <ContainedListItem>Resume-or-create instances — deploy and forget</ContainedListItem>
                  <ContainedListItem>Pause, resume, terminate from the control plane</ContainedListItem>
                  <ContainedListItem>24/7 parked workflows at zero compute cost</ContainedListItem>
                </ContainedList>
              </Stack>
            </Reveal>
          </Column>
        </Grid>

        <Grid style={{ marginTop: "4rem" }}>
          {/* C */}
          <Column sm={4} md={4} lg={7} style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <Reveal>
              <Stack gap={5}>
                <Tag type="purple" size="sm">AI & agents</Tag>
                <Heading style={{ fontSize: "1.75rem" }}>Agents with real tools, not just chat.</Heading>
                <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, fontSize: "1rem" }}>
                  The agent block reasons with your callable functions as tools — query data, book slots, escalate — while
                  the memory block keeps each conversation isolated per session. AI, browser, data and memory, wired on one
                  canvas.
                </p>
                <ContainedList label="" kind="disclosed">
                  <ContainedListItem>Per-session memory — multi-user chat bots, isolated</ContainedListItem>
                  <ContainedListItem>Fail-loudly executors: a red node with a reason, never a silent no-op</ContainedListItem>
                  <ContainedListItem>Workers AI, browser, and your BYOD data in one loop</ContainedListItem>
                </ContainedList>
              </Stack>
            </Reveal>
          </Column>
          <Column sm={4} md={4} lg={9} style={{ display: "flex", alignItems: "center" }}>
            <Reveal delay={120}>
              <BrandImage ratio="16x9" label="Agent + memory flow screenshot" />
            </Reveal>
          </Column>
        </Grid>
      </Section>

      {/* ── 5 · How it works ─────────────────────────────────────────────── */}
      <Section id="how" style={{ background: "var(--cds-layer-01)", paddingTop: "4rem", paddingBottom: "4rem" }}>
        <Reveal>
          <Heading style={{ textAlign: "center", marginBottom: "2.5rem" }}>How it works</Heading>
        </Reveal>
        <Grid>
          <Column sm={4} md={8} lg={12}>
            <Reveal>
              <ProgressIndicator currentIndex={0}>
                <ProgressStep label="First step" description="Drag blocks — triggers, AI, agents, data, HTTP, chat — and wire them on the canvas." />
                <ProgressStep label="Second step" description="Hit Run and watch each node light up in real time: output, error, path, duration." />
                <ProgressStep label="Third step" description="Deploy to a live instance per flow or per chat session. Pause, resume or terminate anytime." />
              </ProgressIndicator>
            </Reveal>
          </Column>
        </Grid>
      </Section>

      {/* ── 6 · Trust / security ─────────────────────────────────────────── */}
      <Section style={{ paddingTop: "4rem", paddingBottom: "4rem" }}>
        <Grid>
          {[
            { Icon: GroupSecurity, t: "Scoped credentials", d: "BYOD secrets are resolved at runtime, owned per user — never baked into the flow." },
            { Icon: Scale, t: "Full control plane", d: "Pause, resume, terminate or deactivate any instance from the dashboard or API." },
            { Icon: Rocket, t: "Durable by default", d: "Cloudflare Workflows park your flow between events — no servers to keep warm." },
          ].map((f, i) => (
            <Column key={f.t} sm={4} md={4} lg={4}>
              <Reveal delay={i * 100}>
                <Tile style={{ height: "100%" }}>
                  <Stack gap={4}>
                    <f.Icon size={24} style={{ color: "var(--cds-interactive)" }} />
                    <Heading style={{ fontSize: "1.05rem" }}>{f.t}</Heading>
                    <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6 }}>{f.d}</p>
                  </Stack>
                </Tile>
              </Reveal>
            </Column>
          ))}
        </Grid>
      </Section>

      {/* ── 7 · FAQ ──────────────────────────────────────────────────────── */}
      <Section id="faq" style={{ background: "var(--cds-layer-01)", paddingTop: "4rem", paddingBottom: "4rem" }}>
        <Grid>
          <Column sm={4} md={8} lg={12}>
            <Reveal>
              <Heading style={{ textAlign: "center", marginBottom: "2rem" }}>Frequently asked questions</Heading>
              <Accordion>
                <AccordionItem title="Do the blocks actually run, or is it a mockup?">
                  <p>Every block executes for real in the engine. If something fails, the node turns red with the exact error — nothing silently no-ops.</p>
                </AccordionItem>
                <AccordionItem title="Can a chat bot serve multiple users at once?">
                  <p>Yes. Each chat session gets its own isolated instance — separate state, separate memory. One deployed flow can serve thousands of parallel conversations.</p>
                </AccordionItem>
                <AccordionItem title="What happens between events?">
                  <p>Your flow parks at the wait point on Cloudflare Workflows — alive, ready, and costing nothing until the next event wakes it.</p>
                </AccordionItem>
                <AccordionItem title="Can I connect my own database?">
                  <p>Yes — Postgres, MySQL and REST connections are supported, with credentials resolved securely per owner at runtime.</p>
                </AccordionItem>
              </Accordion>
            </Reveal>
          </Column>
        </Grid>
      </Section>

      {/* ── 8 · Testimonials ─────────────────────────────────────────────── */}
      <Section style={{ paddingTop: "4rem", paddingBottom: "4rem" }}>
        <Grid>
          <Column sm={4} md={8} lg={12}>
            <Reveal>
              <Heading style={{ textAlign: "center", marginBottom: "2rem" }}>What builders say</Heading>
            </Reveal>
          </Column>
          {TESTIMONIALS.map((t, i) => (
            <Column key={t.name} sm={4} md={4} lg={4}>
              <Reveal delay={i * 100}>
                <Tile style={{ height: "100%" }}>
                  <Stack gap={5}>
                    <Quotes size={28} style={{ color: "var(--cds-interactive)" }} />
                    <p style={{ fontFamily: "Geist", fontSize: "1rem", lineHeight: 1.65, margin: 0 }}>"{t.quote}"</p>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>{t.name}</div>
                      <div style={{ color: "var(--cds-text-secondary)", fontSize: "0.8rem", marginTop: "0.2rem" }}>{t.role}</div>
                    </div>
                  </Stack>
                </Tile>
              </Reveal>
            </Column>
          ))}
        </Grid>
      </Section>

      {/* ── 9 · Final CTA ────────────────────────────────────────────────── */}
      <Section style={{ background: "var(--cds-layer-01)", textAlign: "center", paddingTop: "5rem", paddingBottom: "5rem" }}>
        <Grid>
          <Column sm={4} md={8} lg={12}>
            <Reveal>
              <Stack gap={6}>
                <Heading style={{ fontSize: "clamp(1.6rem, 4vw, 2.5rem)", fontWeight: 800 }}>
                  Simple enough to see.
                  <br />
                  Powerful enough to ship.
                </Heading>
                <p style={{ color: "var(--cds-text-secondary)", fontSize: "1.1rem", margin: 0 }}>Start with a flow. End with a live product.</p>
                <div>
                  <Button size="lg" renderIcon={ArrowRight} onClick={primaryCta}>
                    {authed ? "Go to dashboard" : "Start building free"}
                  </Button>
                </div>
              </Stack>
            </Reveal>
          </Column>
        </Grid>
      </Section>

      {/* ── 10 · Footer ──────────────────────────────────────────────────── */}
      <footer style={{ borderTop: "1px solid var(--cds-border-subtle-01)", padding: "2.5rem 0" }}>
        <Grid>
          <Column sm={2} md={4} lg={3}>
            <Heading style={{ fontSize: "0.9rem", marginBottom: "0.75rem" }}>Product</Heading>
            <Stack gap={3}>
              <Link href="/dashboard">Dashboard</Link>
              <Link href="/editor">Editor</Link>
              <Link href="#features">Features</Link>
            </Stack>
          </Column>
          <Column sm={2} md={4} lg={3}>
            <Heading style={{ fontSize: "0.9rem", marginBottom: "0.75rem" }}>Resources</Heading>
            <Stack gap={3}>
              <Link href="#how">How it works</Link>
              <Link href="#faq">FAQ</Link>
              <Link href="/settings">Settings</Link>
            </Stack>
          </Column>
          <Column sm={2} md={4} lg={3}>
            <Heading style={{ fontSize: "0.9rem", marginBottom: "0.75rem" }}>Company</Heading>
            <Stack gap={3}>
              <Link href="/login">Sign in</Link>
              <Link href="#use-cases">Use cases</Link>
            </Stack>
          </Column>
          <Column sm={2} md={4} lg={3}>
            <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.8rem", lineHeight: 1.6, margin: 0 }}>
              © 2026 Miiglu · Flenq
              <br />
              Built on Cloudflare Workers + Durable Workflows.
            </p>
          </Column>
        </Grid>
      </footer>
    </Theme>
  );
}