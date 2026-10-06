import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import {
  Theme,
  Header,
  HeaderName,
  HeaderNavigation,
  HeaderMenuItem,
  HeaderGlobalBar,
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
  Microphone,
  Store,
  DataBase,
  Automatic,
} from "@carbon/icons-react";
import { Reveal } from "~/components/landing/Reveal";
import { SITE_LINKS, ThemeToggle } from "~/components/marketing/MarketingShell";
import { isAuthenticated } from "~/lib/auth";
import { useAppTheme } from "~/lib/theme";

/** Centered card row. Carbon's column `start` collapses the span (the
 *  `grid-column: span N` rule loses to `grid-column-start`), so rows built that
 *  way render as narrow cards pinned left with dead space on the right. This
 *  container centres and distributes cards on its own. */
function CardRow({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
        gap: "1rem",
        maxWidth: "99rem",
        margin: "0 auto",
        paddingInline: "var(--flenq-gutter)",
      }}
    >
      {children}
    </div>
  );
}

const PAGE_TITLE = "Flenq · Visual automation that actually runs"; const PAGE_DESCRIPTION =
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

// Hero product video: autoplaying, muted, looping, no controls. Muted +
// playsInline is what lets browsers autoplay it at all; the reduced-motion
// guard pauses it for anyone who asked their OS for less movement.
function HeroVideo() {
  const [paused, setPaused] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setPaused(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  // `autoPlay` only applies on mount, so toggling the attribute never paused a
  // video that was already playing — drive the element directly instead.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (paused) {
      v.pause();
    } else {
      void v.play().catch(() => setPaused(true));
    }
  }, [paused]);

  return (
    <div
      style={{
        borderRadius: 6,
        overflow: "hidden",
        border: "1px solid var(--cds-border-subtle-01)",
        background: "var(--cds-layer-01)",
        boxShadow: "0 24px 64px rgba(0,0,0,0.20)",
      }}
    >
      <video
        ref={videoRef}
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        controls={false}
        disablePictureInPicture
        aria-label="Flenq product walkthrough: building a flow on the visual canvas"
        style={{ display: "block", width: "100%", height: "auto" }}
      >
        {/* MP4 first: iOS Safari cannot open the WebM/Matroska container (or
            the Opus track inside it), so the webm alone never plays there. */}
        <source src="/flenq.mp4" type="video/mp4" />
        <source src="/flenq.webm" type="video/webm" />
      </video>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: "0.75rem",
          padding: "0.6rem 0.9rem",
          borderTop: "1px solid var(--cds-border-subtle-01)",
          background: "var(--cds-layer-02)",
          fontSize: "0.75rem",
          color: "var(--cds-text-secondary)",
        }}
      >
        <button
          type="button"
          onClick={() => setPaused((v) => !v)}
          style={{
            border: "1px solid var(--cds-border-subtle-01)",
            background: "var(--cds-layer-01)",
            color: "var(--cds-text-primary)",
            borderRadius: 999,
            padding: "0.2rem 0.7rem",
            fontSize: "0.72rem",
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {paused ? "Play" : "Pause"}
        </button>
      </div>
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
          {SITE_LINKS.map((l) => (
            <HeaderMenuItem key={l.href} href={l.href}>
              {l.label}
            </HeaderMenuItem>
          ))}
        </HeaderNavigation>
        <HeaderGlobalBar>
          <div className="flenq-header-actions">
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
            <Button size="sm" kind="tertiary" renderIcon={UserAvatar} onClick={() => navigate("/dashboard")}>
              {authed ? "Dashboard" : "Sign in"}
            </Button>
          </div>
        </HeaderGlobalBar>
      </Header>

      {/* Mobile-only anchor menu (the anchor rail is hidden below 66rem by Carbon) */}
      {navOpen && (
        <nav aria-label="Mobile" className="flenq-nav-panel">
          {[{ href: "/", label: "Home" }, ...SITE_LINKS].map((l) => (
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
              <Heading style={{ fontSize: "clamp(2.2rem, 5vw, 3.6rem)", fontWeight: 800, lineHeight: 1.08, maxWidth: 900 }}>
                Build the agent. Run it for real.
              </Heading>
            </Reveal>
            <Reveal delay={160}>
              <p style={{ fontSize: "1.1rem", color: "var(--cds-text-secondary)", maxWidth: 680, lineHeight: 1.65, margin: 0 }}>
                Flenq is a canvas and a runtime in one. Compose AI agents, chat assistants and automations out of real
                blocks, wire them to your data and your APIs, then hit Run and watch every step execute live. Or open the
                voice builder and build it by talking, while the canvas wires itself.
              </p>
            </Reveal>
            <Reveal delay={200}>
              <p style={{ fontSize: "0.95rem", color: "var(--cds-text-secondary)", margin: 0 }}>
                Web chat and Telegram. Voice or text while you build. Secrets resolved at runtime. Deploy in one click.
              </p>
            </Reveal>
            <Reveal delay={240}>
              <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", justifyContent: "center" }}>
                <Button size="lg" renderIcon={ArrowRight} onClick={primaryCta}>
                  {authed ? "Go to dashboard" : "Start building free"}
                </Button>
                <Button size="lg" kind="secondary" renderIcon={Store} onClick={() => navigate("/marketplace")}>
                  Browse the marketplace
                </Button>
                <Button size="lg" kind="tertiary" onClick={() => navigate("/editor")}>
                  Open the editor
                </Button>
              </div>
            </Reveal>
          </Column>
          <Column sm={4} md={8} lg={16} style={{ marginTop: "3rem" }}>
            <Reveal delay={200}>
              <HeroVideo />
            </Reveal>
          </Column>
        </Grid>
      </Section>

      {/* What you can build — the three agent surfaces */}
      <Section style={{ paddingTop: "3rem", paddingBottom: "1rem" }}>
        <CardRow>
          {[
            {
              Icon: Flow,
              t: "AI agents",
              d: "Reason step by step, call real tools, keep per-conversation memory. Bring your own model or run on ours.",
              tags: ["Tools", "Memory", "BYO models"],
            },
            {
              Icon: UserAvatar,
              t: "Chat assistants",
              d: "Deploy once and serve thousands of conversations on web chat or Telegram, each isolated with its own session state.",
              tags: ["Chat widget", "Web chat", "Sessions"],
            },
            {
              Icon: Microphone,
              t: "Voice builder",
              d: "Talk while you build. The voice builder adds blocks, wires them, sets properties and narrates every change as it happens.",
              tags: ["Live voice", "Edit by talking", "No keys needed"],
            },
          ].map((p, i) => (
            <Reveal key={p.t} delay={i * 100}>
              <Tile style={{ height: "100%" }}>
                <Stack gap={4}>
                  <p.Icon size={24} style={{ color: "var(--cds-interactive)" }} />
                  <Heading style={{ fontSize: "1.1rem" }}>{p.t}</Heading>
                  <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6, margin: 0 }}>{p.d}</p>
                  <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                    {p.tags.map((t) => (
                      <Tag key={t} type="blue" size="sm">
                        {t}
                      </Tag>
                    ))}
                  </div>
                </Stack>
              </Tile>
            </Reveal>
          ))}
        </CardRow>
      </Section>

      {/* Marketplace teaser */}
      <Section id="marketplace" style={{ paddingTop: "1rem", paddingBottom: "3rem" }}>
        <CardRow>
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", padding: "0.5rem 0" }}>
            <Reveal>
              <Stack gap={5}>
                <Tag type="teal" size="sm" style={{ width: "fit-content" }}>
                  Marketplace
                </Tag>
                <Heading style={{ fontSize: "clamp(1.6rem, 3.4vw, 2.3rem)" }}>
                  Skip the blank canvas. Start from a flow that already runs.
                </Heading>
                <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, fontSize: "1rem", margin: 0 }}>
                  Telegram support desks, poll bots, research pipelines, commerce back offices. Every
                  blueprint is a real flow made of the same blocks you get, not a mockup: open it, hit Run, watch the live
                  trace, then change whatever does not fit your business.
                </p>
                <div>
                  <Button size="md" renderIcon={ArrowRight} onClick={() => navigate("/marketplace")}>
                    Browse all blueprints
                  </Button>
                </div>
              </Stack>
            </Reveal>
          </div>
          <div style={{ display: "flex", alignItems: "center" }}>
            <Reveal delay={120}>
              <Stack gap={3}>
                {[
                  { Icon: Automatic, t: "Telegram support desk", d: "Routes questions, escalates, remembers each chat" },
                  { Icon: Microphone, t: "Voice builder", d: "Edit the canvas by talking to it" },
                  { Icon: DataBase, t: "Research pipeline", d: "Web search, summarize, store the result" },
                  { Icon: Code, t: "Commerce ops", d: "Orders, leads and spreadsheets in sync" },
                ].map((row) => (
                  <Tile key={row.t}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                      <row.Icon size={20} style={{ color: "var(--cds-interactive)", flexShrink: 0 }} />
                      <div>
                        <div style={{ fontSize: "0.9rem", fontWeight: 600 }}>{row.t}</div>
                        <div style={{ fontSize: "0.78rem", color: "var(--cds-text-secondary)" }}>{row.d}</div>
                      </div>
                    </div>
                  </Tile>
                ))}
              </Stack>
            </Reveal>
          </div>
        </CardRow>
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
            {[
              "Triggers",
              "AI agents",
              "Voice builder",
              "Chat & Telegram",
              "HTTP & APIs",
              "Data stores",
              "Conditions & switches",
              "Custom code",
              "Live traces",
            ].map((t) => (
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
          <Column className="flenq-feature-col--text" sm={4} md={4} lg={7} style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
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
          <Column className="flenq-feature-col--shot" sm={4} md={4} lg={9} style={{ display: "flex", alignItems: "center" }}>
            <Reveal delay={120}>
              <ShotFrame label="Live trace screenshot: nodes lighting up" tint={TINT_TEAL} />
            </Reveal>
          </Column>
        </Grid>

        <Grid style={{ marginTop: "4rem" }}>
          <Column className="flenq-feature-col--shot" sm={4} md={4} lg={9} style={{ display: "flex", alignItems: "center" }}>
            <Reveal delay={120}>
              <ShotFrame label="Triggers screenshot: webhook, cron and poll wiring" tint={TINT_SKY} />
            </Reveal>
          </Column>
          <Column className="flenq-feature-col--text" sm={4} md={4} lg={7} style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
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
          <Column className="flenq-feature-col--text" sm={4} md={4} lg={7} style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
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
          <Column className="flenq-feature-col--shot" sm={4} md={4} lg={9} style={{ display: "flex", alignItems: "center" }}>
            <Reveal delay={120}>
              <ShotFrame label="Agent + memory flow screenshot" tint={TINT_PURPLE} />
            </Reveal>
          </Column>
        </Grid>

        <Grid style={{ marginTop: "4rem" }}>
          <Column className="flenq-feature-col--shot" sm={4} md={4} lg={9} style={{ display: "flex", alignItems: "center" }}>
            <Reveal delay={120}>
              <ShotFrame label="Voice builder: talk to shape the flow" tint={TINT_TEAL} />
            </Reveal>
          </Column>
          <Column className="flenq-feature-col--text" sm={4} md={4} lg={7} style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <Reveal>
              <Stack gap={5}>
                <Tag type="teal" size="sm">Voice builder</Tag>
                <Heading style={{ fontSize: "1.75rem" }}>Say what you want. Watch the canvas do it.</Heading>
                <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, fontSize: "1rem" }}>
                  Open the headset tab in the editor and start a call. Say "add a webhook named Orders, connect it to a
                  script that scores each order, five second timeout" and the blocks appear and wire themselves as you talk.
                  Ask it to test a node, run the flow, undo, or save, and it does exactly that, narrating what it changed.
                  It edits the canvas you are building, not a deployed agent your customers call.
                </p>
                <ContainedList label="" kind="disclosed">
                  <ContainedListItem>Every change goes through the same validation as the canvas, so nothing invalid ships</ContainedListItem>
                  <ContainedListItem>Voice and text drive the same agent, so you can switch mid-thought</ContainedListItem>
                  <ContainedListItem>Speech recognition and replies run on built-in models, no API keys required</ContainedListItem>
                </ContainedList>
              </Stack>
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
        <CardRow>
          {STEPS.map((s, i) => (
            <Reveal key={s.n} delay={i * 100}>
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
          ))}
        </CardRow>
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
        <CardRow>
          {[
            { Icon: GroupSecurity, t: "Scoped credentials", d: "Your secrets are resolved at runtime and owned per user, never baked into the flow." },
            { Icon: Scale, t: "Full control plane", d: "Pause, resume, terminate or deactivate any flow from the dashboard or API." },
            { Icon: Rocket, t: "Durable by default", d: "Flows park themselves between events and cost nothing while waiting. No servers to keep warm." },
          ].map((f, i) => (
            <Reveal key={f.t} delay={i * 100}>
              <Tile style={{ height: "100%" }}>
                <Stack gap={4}>
                  <f.Icon size={24} style={{ color: "var(--cds-interactive)" }} />
                  <Heading style={{ fontSize: "1.05rem" }}>{f.t}</Heading>
                  <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6 }}>{f.d}</p>
                </Stack>
              </Tile>
            </Reveal>
          ))}
        </CardRow>
      </Section>

      {/* FAQ */}
      <Section id="faq" style={{ background: "var(--cds-layer-01)", paddingTop: "4.5rem", paddingBottom: "4.5rem" }}>
        <div style={{ maxWidth: "50rem", margin: "0 auto", paddingInline: "var(--flenq-gutter)" }}>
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
              <AccordionItem title="Can I build by voice?">
                <p>Yes. The voice builder is a live voice session inside the editor: you talk, and it adds blocks, wires edges, sets properties, tests and saves on the canvas you are building. Speech runs on built-in models, so there are no keys to configure.</p>
              </AccordionItem>
              <AccordionItem title="Which channels can a deployed flow answer on?">
                <p>Web chat and Telegram today. Other channels are on the roadmap. Each conversation is isolated in its own session, so parallel users never share state.</p>
              </AccordionItem>
              <AccordionItem title="What happens between events?">
                <p>Your flow pauses safely and wakes the moment the next event arrives. While it waits, it costs nothing.</p>
              </AccordionItem>
              <AccordionItem title="Can I connect my own database?">
                <p>Yes. Postgres, MySQL and REST connections are supported, with credentials resolved securely per owner at runtime.</p>
              </AccordionItem>
            </Accordion>
          </Reveal>
        </div>
      </Section>

      {/* Value props */}
      <Section style={{ paddingTop: "4.5rem", paddingBottom: "4.5rem" }}>
        <Reveal>
          <Heading style={{ textAlign: "center", marginBottom: "2.5rem", fontSize: "clamp(1.5rem, 3vw, 2rem)" }}>
            Why teams pick Flenq
          </Heading>
        </Reveal>
        <CardRow>
          {VALUE_PROPS.map((v, i) => (
            <Reveal key={v.title} delay={i * 100}>
              <Tile style={{ height: "100%" }}>
                <Stack gap={4}>
                  <v.Icon size={28} style={{ color: "var(--cds-interactive)" }} />
                  <Heading style={{ fontSize: "1.05rem" }}>{v.title}</Heading>
                  <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.65, margin: 0 }}>{v.desc}</p>
                </Stack>
              </Tile>
            </Reveal>
          ))}
        </CardRow>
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
                    onClick={() => navigate("/marketplace")}
                    style={{ background: "transparent", color: "#ffffff", border: "1px solid rgba(255,255,255,0.6)" }}
                  >
                    Browse the marketplace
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
              <Link href="/marketplace">Marketplace</Link>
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
              Runs on durable workflows that resume after deploys and crashes.
            </p>
            <img
              src="/cloudflare-logo.svg"
              alt="Cloudflare"
              height={26}
              loading="lazy"
              style={{ height: 26, width: "auto", display: "block", marginTop: "1rem" }}
            />
            <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.8rem", margin: "0.4rem 0 0" }}>
              Built on Cloudflare by{" "}
              <a href="https://labs.miiglu.com" target="_blank" rel="noreferrer" style={{ color: "inherit" }}>
                Miiglu Labs
              </a>
            </p>
          </Column>
        </Grid>
      </footer>
    </Theme>
  );
}
