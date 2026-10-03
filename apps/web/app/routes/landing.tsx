import { useState } from "react";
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
  AspectRatio,
  Tag,
  ContainedList,
  ContainedListItem,
  Accordion,
  AccordionItem,
  Link,
} from "@carbon/react";
import {
  ArrowRight,
  Flow,
  Plug,
  Sun,
  Moon,
  UserAvatar,
  GroupSecurity,
  Scale,
  Rocket,
  Menu,
  Close,
  Image,
  Education,
  Enterprise,
  Code,
  Money,
} from "@carbon/icons-react";
import { Reveal } from "~/components/landing/Reveal";
import { isAuthenticated } from "~/lib/auth";
import { useAppTheme } from "~/lib/theme";

const PAGE_TITLE = "Flenq · Visual automation that actually runs";
const PAGE_DESCRIPTION =
  "Build AI agents, chat assistants and data automations on one visual canvas. Every block executes for real: watch each step live, catch failures the moment they happen, and ship in one click.";

export function meta() {
  return [
    { title: PAGE_TITLE },
    { name: "description", content: PAGE_DESCRIPTION },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "Flenq" },
    { property: "og:title", content: PAGE_TITLE },
    { property: "og:description", content: PAGE_DESCRIPTION },
    { property: "og:url", content: "https://flenq.com" },
    { name: "twitter:card", content: "summary" },
    { name: "twitter:title", content: PAGE_TITLE },
    { name: "twitter:description", content: PAGE_DESCRIPTION },
  ];
}

const NAV_LINKS = [
  { href: "#features", label: "Features" },
  { href: "#use-cases", label: "Use cases" },
  { href: "#how", label: "How it works" },
  { href: "#faq", label: "FAQ" },
];

const TINT_TEAL = "linear-gradient(135deg, rgba(20,184,166,0.16), rgba(14,165,233,0.10))";
const TINT_SKY = "linear-gradient(135deg, rgba(14,165,233,0.16), rgba(99,102,241,0.10))";
const TINT_PURPLE = "linear-gradient(135deg, rgba(139,92,246,0.16), rgba(236,72,153,0.10))";

// Browser-style frame for product screenshots (placeholder art until real shots land)
function ShotFrame({ label, tint = TINT_TEAL, ratio = "16x9" }: { label: string; tint?: string; ratio?: string }) {
  return (
    <div
      style={{
        borderRadius: 12,
        overflow: "hidden",
        border: "1px solid var(--cds-border-subtle-01)",
        background: "var(--cds-layer-01)",
        boxShadow: "0 16px 48px rgba(0,0,0,0.14)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "10px 14px",
          borderBottom: "1px solid var(--cds-border-subtle-01)",
          background: "var(--cds-layer-02)",
        }}
      >
        <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#ff5f57" }} />
        <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#febc2e" }} />
        <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#28c840" }} />
      </div>
      <AspectRatio ratio={ratio as never}>
        <div
          style={{
            height: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            background: tint,
          }}
        >
          <Image size={24} />
          <span style={{ fontSize: 12, color: "var(--cds-text-secondary)", textAlign: "center", padding: "0 1rem" }}>{label}</span>
        </div>
      </AspectRatio>
    </div>
  );
}

// Use-case personas
const USE_CASES = [
  {
    Icon: Education,
    accent: "#14b8a6",
    persona: "For students",
    headline: "Turn a class project into something that actually runs",
    desc: "Summarize papers, collect sources from the web, or build a study assistant from your own notes. From idea to a working automation in an afternoon, no setup and no servers.",
    flow: ["Research assistant", "Study chatbot", "Organized notes"],
  },
  {
    Icon: Money,
    accent: "#0ea5e9",
    persona: "For business owners",
    headline: "Run the busywork on autopilot",
    desc: "Answer customer questions the moment they arrive, follow up with every lead, and keep bookings, orders and spreadsheets in sync, without hiring an ops team.",
    flow: ["24/7 customer replies", "Lead follow-ups", "Orders synced"],
  },
  {
    Icon: Enterprise,
    accent: "#8b5cf6",
    persona: "For enterprises",
    headline: "Automation your security team can sign off on",
    desc: "Secrets stay scoped per user and resolve only at runtime. Every run leaves a full trace of what happened, and admins can pause, resume or stop any flow from one dashboard.",
    flow: ["Scoped credentials", "Full control plane", "Audit-ready traces"],
  },
  {
    Icon: Code,
    accent: "#f59e0b",
    persona: "For developers",
    headline: "Skip the glue code, keep full control",
    desc: "Webhooks, schedules, HTTP calls, custom code blocks and your own AI models on one canvas. Deploy once, watch every execution, and never babysit a server.",
    flow: ["Webhooks + schedules", "Custom code", "Your AI models"],
  },
];

// How it works
const STEPS = [
  { n: "1", t: "Build", d: "Drag blocks onto the canvas: triggers, AI, data, chat. Connect them and your flow is ready to run." },
  { n: "2", t: "Watch", d: "Hit Run and see every step light up in real time: output, errors, the path taken, and how long each block ran." },
  { n: "3", t: "Ship", d: "Deploy in one click. Pause, resume or stop any flow anytime from the dashboard." },
];

// Value props (honest product truths, no placeholder quotes)
const VALUE_PROPS = [
  {
    Icon: Flow,
    title: "Nothing is a black box",
    desc: "Every run shows what each block received, what it returned, how long it took, and why anything failed. Debugging is reading, not guessing.",
  },
  {
    Icon: Rocket,
    title: "Idea to live, without the glue code",
    desc: "Build, test and deploy from one canvas. Your flows run in production on global infrastructure you never have to manage.",
  },
  {
    Icon: Plug,
    title: "Bring your own everything",
    desc: "Your database, your APIs, your AI keys: connected once, resolved securely at runtime, always under your control.",
  },
];

export default function Landing() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useAppTheme();
  const authed = isAuthenticated();
  const primaryCta = () => navigate(authed ? "/dashboard" : "/login");
  const [navOpen, setNavOpen] = useState(false);

  return (
    <Theme theme={theme}>
      <Header aria-label="Flenq">
        <button
          className="flenq-nav-toggle"
          aria-label={navOpen ? "Close menu" : "Open menu"}
          aria-expanded={navOpen}
          onClick={() => setNavOpen((v) => !v)}
        >
          {navOpen ? <Close size={20} /> : <Menu size={20} />}
        </button>
        <HeaderName href="/" prefix="">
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

      {/* Mobile-only anchor menu (the anchor rail is hidden below 66rem by Carbon) */}
      {navOpen && (
        <nav aria-label="Mobile" className="flenq-nav-panel">
          {NAV_LINKS.map((l) => (
            <a key={l.href} href={l.href} onClick={() => setNavOpen(false)}>
              {l.label}
            </a>
          ))}
        </nav>
      )}

      {/* Hero */}
      <Section
        style={{
          paddingTop: "7rem",
          paddingBottom: "4rem",
          background: "radial-gradient(70% 55% at 50% 0%, rgba(20,184,166,0.14), transparent 70%)",
        }}
      >
        <Grid>
          <Column
            sm={4}
            md={8}
            lg={16}
            style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: "1.25rem" }}
          >
            <Reveal>
              <Tag type="teal" size="sm">
                Now in early access
              </Tag>
            </Reveal>
            <Reveal delay={80}>
              <Heading style={{ fontSize: "clamp(2.4rem, 5.5vw, 4rem)", fontWeight: 800, lineHeight: 1.06, maxWidth: 860 }}>
                Put your busywork on <span style={{ color: "var(--cds-interactive)" }}>autopilot</span>.
              </Heading>
            </Reveal>
            <Reveal delay={160}>
              <p style={{ fontSize: "1.15rem", color: "var(--cds-text-secondary)", maxWidth: 640, lineHeight: 1.65, margin: 0 }}>
                Turn your ideas into live workflows you can actually watch work. Build AI agents, chat assistants and data
                automations on one canvas, watch every step execute in real time, and ship to production in one click.
              </p>
            </Reveal>
            <Reveal delay={200}>
              <p style={{ fontSize: "0.95rem", color: "var(--cds-text-secondary)", margin: 0 }}>
                No servers to manage. No black boxes. No guessing why something broke.
              </p>
            </Reveal>
            <Reveal delay={240}>
              <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", justifyContent: "center" }}>
                <Button size="lg" renderIcon={ArrowRight} onClick={primaryCta}>
                  {authed ? "Go to dashboard" : "Start building free"}
                </Button>
                <Button size="lg" kind="secondary" onClick={() => navigate("/editor")}>
                  Open the editor
                </Button>
              </div>
            </Reveal>
          </Column>
          <Column sm={4} md={8} lg={16} style={{ marginTop: "3rem" }}>
            <Reveal delay={200}>
              <ShotFrame label="Product screenshot: the editor with a live execution trace" tint={TINT_TEAL} />
            </Reveal>
          </Column>
        </Grid>
      </Section>

      {/* Capability band */}
      <Section style={{ paddingTop: "2.5rem", paddingBottom: "2.5rem" }}>
        <Reveal>
          <p
            style={{
              textAlign: "center",
              fontSize: "0.8rem",
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "var(--cds-text-secondary)",
              margin: "0 0 1.25rem",
            }}
          >
            One canvas for the whole workflow
          </p>
        </Reveal>
        <Reveal delay={80}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "0.5rem" }}>
            {["Triggers", "AI agents", "Chat", "HTTP & APIs", "Data stores", "Conditions & switches", "Custom code", "Live traces"].map(
              (t) => (
                <Tag key={t} type="gray" size="lg">
                  {t}
                </Tag>
              ),
            )}
          </div>
        </Reveal>
      </Section>

      {/* Use cases */}
      <Section id="use-cases" style={{ background: "var(--cds-layer-01)", paddingTop: "4.5rem", paddingBottom: "4.5rem" }}>
        <Reveal>
          <Heading style={{ textAlign: "center", marginBottom: "0.5rem", fontSize: "clamp(1.5rem, 3vw, 2rem)" }}>
            Flenq for every kind of builder
          </Heading>
          <p style={{ textAlign: "center", color: "var(--cds-text-secondary)", marginBottom: "2.5rem", maxWidth: 560, marginInline: "auto" }}>
            From a school project to production systems: same canvas, same live traces, same one-click deploy.
          </p>
        </Reveal>
        <Grid>
          {USE_CASES.map((u, i) => (
            <Column key={u.persona} sm={4} md={4} lg={4}>
              <Reveal delay={i * 100}>
                <ClickableTile onClick={() => navigate("/editor")} style={{ height: "100%", borderTop: `3px solid ${u.accent}` }}>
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

      {/* Features */}
      <Section id="features" style={{ paddingTop: "4.5rem", paddingBottom: "2rem" }}>
        <Reveal>
          <Heading style={{ textAlign: "center", marginBottom: "0.5rem", fontSize: "clamp(1.5rem, 3vw, 2rem)" }}>
            See exactly what your automation is doing
          </Heading>
          <p style={{ textAlign: "center", color: "var(--cds-text-secondary)", marginBottom: "3.5rem", maxWidth: 560, marginInline: "auto" }}>
            Three reasons teams trust Flenq with production work.
          </p>
        </Reveal>
        <Grid>
          <Column sm={4} md={4} lg={7} style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <Reveal>
              <Stack gap={5}>
                <Tag type="teal" size="sm">Live execution trace</Tag>
                <Heading style={{ fontSize: "1.75rem" }}>Watch every block run, in real time.</Heading>
                <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, fontSize: "1rem" }}>
                  Hit Run and the canvas comes alive: each block pulses while it executes, then earns a green check or a red
                  cross. Click any node to inspect its output, error and duration. Debugging becomes reading, not guessing.
                </p>
                <ContainedList label="" kind="disclosed">
                  <ContainedListItem>Every step shows running, success, or the exact error</ContainedListItem>
                  <ContainedListItem>See which path the flow actually took</ContainedListItem>
                  <ContainedListItem>Live updates as they happen, with no polling or refreshing</ContainedListItem>
                </ContainedList>
              </Stack>
            </Reveal>
          </Column>
          <Column sm={4} md={4} lg={9} style={{ display: "flex", alignItems: "center" }}>
            <Reveal delay={120}>
              <ShotFrame label="Live trace screenshot: nodes lighting up" tint={TINT_TEAL} />
            </Reveal>
          </Column>
        </Grid>

        <Grid style={{ marginTop: "4rem" }}>
          <Column sm={4} md={4} lg={9} style={{ display: "flex", alignItems: "center" }}>
            <Reveal delay={120}>
              <ShotFrame label="Triggers screenshot: webhook, cron and poll wiring" tint={TINT_SKY} />
            </Reveal>
          </Column>
          <Column sm={4} md={4} lg={7} style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <Reveal>
              <Stack gap={5}>
                <Tag type="blue" size="sm">Durable triggers</Tag>
                <Heading style={{ fontSize: "1.75rem" }}>Flows that wait. Then wake on the event.</Heading>
                <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, fontSize: "1rem" }}>
                  Webhooks, schedules, database polls, platform data changes: every trigger parks your flow and resumes it
                  the moment the event arrives. No polling loops, no missed events, no zombie processes. One live flow per
                  customer, or one per chat session.
                </p>
                <ContainedList label="" kind="disclosed">
                  <ContainedListItem>Deploy once, and flows wake themselves when the event arrives</ContainedListItem>
                  <ContainedListItem>Pause, resume or stop any flow from the dashboard</ContainedListItem>
                  <ContainedListItem>Waiting flows cost nothing until they run</ContainedListItem>
                </ContainedList>
              </Stack>
            </Reveal>
          </Column>
        </Grid>

        <Grid style={{ marginTop: "4rem" }}>
          <Column sm={4} md={4} lg={7} style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <Reveal>
              <Stack gap={5}>
                <Tag type="purple" size="sm">AI & agents</Tag>
                <Heading style={{ fontSize: "1.75rem" }}>Agents with real tools, not just chat.</Heading>
                <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, fontSize: "1rem" }}>
                  Give your agent real jobs: look up orders, book slots, escalate to a human. Every conversation gets its
                  own memory, so thousands of users can talk at once without tripping over each other. Bring your own AI
                  models, data and APIs.
                </p>
                <ContainedList label="" kind="disclosed">
                  <ContainedListItem>Every conversation gets its own memory, safe for many users at once</ContainedListItem>
                  <ContainedListItem>Failures show exactly what broke and why, never a silent no-op</ContainedListItem>
                  <ContainedListItem>Bring your own AI models, data sources and APIs</ContainedListItem>
                </ContainedList>
              </Stack>
            </Reveal>
          </Column>
          <Column sm={4} md={4} lg={9} style={{ display: "flex", alignItems: "center" }}>
            <Reveal delay={120}>
              <ShotFrame label="Agent + memory flow screenshot" tint={TINT_PURPLE} />
            </Reveal>
          </Column>
        </Grid>
      </Section>

      {/* How it works */}
      <Section id="how" style={{ background: "var(--cds-layer-01)", paddingTop: "4.5rem", paddingBottom: "4.5rem" }}>
        <Reveal>
          <Heading style={{ textAlign: "center", marginBottom: "2.5rem", fontSize: "clamp(1.5rem, 3vw, 2rem)" }}>
            From idea to live in three steps
          </Heading>
        </Reveal>
        <Grid>
          {STEPS.map((s, i) => (
            <Column key={s.n} sm={4} md={4} lg={{ span: 4, start: 3 }}>
              <Reveal delay={i * 100}>
                <Tile style={{ height: "100%", background: "var(--cds-layer-02)" }}>
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: "50%",
                      background: "rgba(20,184,166,0.15)",
                      color: "#0f766e",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontWeight: 800,
                      fontSize: "1.15rem",
                      marginBottom: "0.9rem",
                    }}
                  >
                    {s.n}
                  </div>
                  <Heading style={{ fontSize: "1.15rem", marginBottom: "0.45rem" }}>{s.t}</Heading>
                  <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.92rem", lineHeight: 1.65, margin: 0 }}>{s.d}</p>
                </Tile>
              </Reveal>
            </Column>
          ))}
        </Grid>
      </Section>

      {/* Trust */}
      <Section style={{ paddingTop: "4.5rem", paddingBottom: "4.5rem" }}>
        <Reveal>
          <Heading style={{ textAlign: "center", marginBottom: "0.5rem", fontSize: "clamp(1.5rem, 3vw, 2rem)" }}>
            In control, from first block to production
          </Heading>
          <p style={{ textAlign: "center", color: "var(--cds-text-secondary)", marginBottom: "2.5rem" }}>
            Security and control are part of the product, not an afterthought.
          </p>
        </Reveal>
        <Grid>
          {[
            { Icon: GroupSecurity, t: "Scoped credentials", d: "Your secrets are resolved at runtime and owned per user, never baked into the flow." },
            { Icon: Scale, t: "Full control plane", d: "Pause, resume, terminate or deactivate any flow from the dashboard or API." },
            { Icon: Rocket, t: "Durable by default", d: "Flows park themselves between events and cost nothing while waiting. No servers to keep warm." },
          ].map((f, i) => (
            <Column key={f.t} sm={4} md={4} lg={{ span: 4, start: 3 }}>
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

      {/* FAQ */}
      <Section id="faq" style={{ background: "var(--cds-layer-01)", paddingTop: "4.5rem", paddingBottom: "4.5rem" }}>
        <Grid>
          <Column sm={4} md={8} lg={{ span: 8, start: 5 }}>
            <Reveal>
              <Heading style={{ textAlign: "center", marginBottom: "2rem", fontSize: "clamp(1.5rem, 3vw, 2rem)" }}>
                Frequently asked questions
              </Heading>
              <Accordion>
                <AccordionItem title="Is this just a diagram, or does it really run?">
                  <p>Every block executes for real. If something fails, the block turns red with the exact error. Nothing fails silently.</p>
                </AccordionItem>
                <AccordionItem title="Can a chat bot serve multiple users at once?">
                  <p>Yes. Each chat session gets its own isolated instance, with separate state and memory. One deployed flow can serve thousands of parallel conversations.</p>
                </AccordionItem>
                <AccordionItem title="What happens between events?">
                  <p>Your flow pauses safely and wakes the moment the next event arrives. While it waits, it costs nothing.</p>
                </AccordionItem>
                <AccordionItem title="Can I connect my own database?">
                  <p>Yes. Postgres, MySQL and REST connections are supported, with credentials resolved securely per owner at runtime.</p>
                </AccordionItem>
              </Accordion>
            </Reveal>
          </Column>
        </Grid>
      </Section>

      {/* Value props */}
      <Section style={{ paddingTop: "4.5rem", paddingBottom: "4.5rem" }}>
        <Reveal>
          <Heading style={{ textAlign: "center", marginBottom: "2.5rem", fontSize: "clamp(1.5rem, 3vw, 2rem)" }}>
            Why teams pick Flenq
          </Heading>
        </Reveal>
        <Grid>
          {VALUE_PROPS.map((v, i) => (
            <Column key={v.title} sm={4} md={4} lg={{ span: 4, start: 3 }}>
              <Reveal delay={i * 100}>
                <Tile style={{ height: "100%" }}>
                  <Stack gap={4}>
                    <v.Icon size={28} style={{ color: "var(--cds-interactive)" }} />
                    <Heading style={{ fontSize: "1.05rem" }}>{v.title}</Heading>
                    <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.65, margin: 0 }}>{v.desc}</p>
                  </Stack>
                </Tile>
              </Reveal>
            </Column>
          ))}
        </Grid>
      </Section>

      {/* Final CTA */}
      <Section
        style={{
          background: "linear-gradient(135deg, #0d9488 0%, #0f766e 55%, #134e4a 100%)",
          textAlign: "center",
          paddingTop: "5.5rem",
          paddingBottom: "5.5rem",
        }}
      >
        <Grid>
          <Column sm={4} md={8} lg={16}>
            <Reveal>
              <Stack gap={6}>
                <Heading style={{ fontSize: "clamp(1.7rem, 4vw, 2.6rem)", fontWeight: 800, color: "#ffffff" }}>
                  Simple enough to see.
                  <br />
                  Powerful enough to ship.
                </Heading>
                <p style={{ color: "rgba(255,255,255,0.85)", fontSize: "1.1rem", margin: 0 }}>
                  Start with a flow. End with a live product.
                </p>
                <div style={{ display: "flex", gap: "0.75rem", justifyContent: "center", flexWrap: "wrap" }}>
                  <Button
                    size="lg"
                    onClick={primaryCta}
                    style={{ background: "#ffffff", color: "#134e4a", border: "1px solid #ffffff" }}
                    renderIcon={ArrowRight}
                  >
                    {authed ? "Go to dashboard" : "Start building free"}
                  </Button>
                  <Button
                    size="lg"
                    kind="secondary"
                    onClick={() => navigate("/editor")}
                    style={{ background: "transparent", color: "#ffffff", border: "1px solid rgba(255,255,255,0.6)" }}
                  >
                    Open the editor
                  </Button>
                </div>
              </Stack>
            </Reveal>
          </Column>
        </Grid>
      </Section>

      {/* Footer */}
      <footer style={{ borderTop: "1px solid var(--cds-border-subtle-01)", padding: "2.5rem 0" }}>
        <Grid>
          <Column sm={2} md={4} lg={4}>
            <Heading style={{ fontSize: "0.9rem", marginBottom: "0.75rem" }}>Product</Heading>
            <Stack gap={3}>
              <Link href="/dashboard">Dashboard</Link>
              <Link href="/editor">Editor</Link>
              <Link href="#features">Features</Link>
            </Stack>
          </Column>
          <Column sm={2} md={4} lg={4}>
            <Heading style={{ fontSize: "0.9rem", marginBottom: "0.75rem" }}>Resources</Heading>
            <Stack gap={3}>
              <Link href="#how">How it works</Link>
              <Link href="#faq">FAQ</Link>
              <Link href="/settings">Settings</Link>
            </Stack>
          </Column>
          <Column sm={2} md={4} lg={4}>
            <Heading style={{ fontSize: "0.9rem", marginBottom: "0.75rem" }}>Company</Heading>
            <Stack gap={3}>
              <Link href="/login">Sign in</Link>
              <Link href="#use-cases">Use cases</Link>
            </Stack>
          </Column>
          <Column sm={2} md={4} lg={4}>
            <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.8rem", lineHeight: 1.6, margin: 0 }}>
              © 2026 Flenq
              <br />
              Built on Cloudflare Workers + Durable Workflows.
            </p>
          </Column>
        </Grid>
      </footer>
    </Theme>
  );
}
