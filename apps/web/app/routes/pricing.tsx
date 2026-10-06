import { Section, Heading, Tile, Tag, Stack, ContainedList, ContainedListItem } from "@carbon/react";
import { Code, Money, Education } from "@carbon/icons-react";
import { MarketingShell, PageHero, CtaBand, CardRow } from "~/components/marketing/MarketingShell";
import { Reveal } from "~/components/landing/Reveal";

export function meta() {
  return [
    { title: "Flenq pricing · Start free, pay as you grow" },
    {
      name: "description",
      content:
        "Flenq pricing: a free tier for building and testing flows, then pay for runs, AI usage and seats. No per-block fees, no server costs.",
    },
    { property: "og:title", content: "Flenq pricing" },
    {
      property: "og:description",
      content: "Free to build and deploy. Pay for what actually runs.",
    },
  ];
}

const PLANS = [
  {
    name: "Free",
    price: "$0",
    cadence: "forever",
    blurb: "Everything you need to build, test and deploy your first real flows.",
    features: [
      "Unlimited flows and canvas drafts",
      "Test any block before you deploy",
      "1 deployed flow",
      "10,000 AI runs per month on platform models",
      "Community support",
    ],
    cta: "Start building",
    highlight: false,
  },
  {
    name: "Pro",
    price: "$29",
    cadence: "per month",
    blurb: "For people shipping agents and automations that customers actually talk to.",
    features: [
      "Unlimited deployed flows",
      "200,000 AI runs per month on platform models",
      "Bring your own AI keys at no extra cost",
      "Flow versioning and rollback",
      "Email support",
    ],
    cta: "Start 14-day trial",
    highlight: true,
  },
  {
    name: "Team",
    price: "$99",
    cadence: "per month",
    blurb: "For small teams sharing flows, credentials and an audit trail.",
    features: [
      "Everything in Pro",
      "5 seats included",
      "Shared workspace and flow ownership",
      "Scoped credentials per user",
      "Audit log of every run and change",
      "Priority support",
    ],
    cta: "Talk to us",
    highlight: false,
  },
  {
    name: "Enterprise",
    price: "Custom",
    cadence: "annual",
    blurb: "For regulated teams that need deployment controls and a paper trail.",
    features: [
      "Everything in Team",
      "Unlimited seats",
      "SSO and SCIM provisioning",
      "VPC or dedicated deployment options",
      "Custom data residency",
      "99.9% uptime SLA and a named contact",
    ],
    cta: "Contact sales",
    highlight: false,
  },
];

const FAQ = [
  {
    q: "What counts as an AI run?",
    a: "One block execution that calls a model: an AI step, an agent turn, or a web search. Retries count as additional runs. Blocks that do not touch a model, like HTTP calls and database writes, are free.",
  },
  {
    q: "Do I pay for infrastructure?",
    a: "No. Waiting flows cost nothing while they are parked between events, because they are not holding compute while they wait. There are no servers to size and no idle compute bill.",
  },
  {
    q: "Can I bring my own AI keys?",
    a: "Yes, on Pro and above. Keys live in the vault, are resolved at runtime, and are never written into a flow. If you do not bring a key, platform models are billed from your included credits.",
  },
  {
    q: "What happens if I exceed my plan?",
    a: "Nothing breaks mid-run. We notify you, and you can upgrade, add credits, or let overage billing continue. Deployed flows are never paused without warning.",
  },
  {
    q: "Is there a discount for students or open source?",
    a: "Yes to both. Students and educators get Pro free with a school email. Open-source maintainers get Pro free for public repositories.",
  },
];

export default function Pricing() {
  return (
    <MarketingShell>
      <PageHero
        eyebrow="Pricing"
        title="Free to build. Pay for what actually runs."
        body="You are never billed for blocks that do nothing, or for flows that are parked waiting for an event. You are billed for real work: model calls and agent turns."
      >
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          {["No per-block fees", "No idle compute", "Cancel anytime", "Bring your own keys"].map((t) => (
            <Tag key={t} type="gray" size="lg">
              {t}
            </Tag>
          ))}
        </div>
      </PageHero>

      <Section style={{ paddingTop: 0, paddingBottom: "4rem" }}>
        <CardRow>
          {PLANS.map((p, i) => (
            <Reveal key={p.name} delay={i * 80}>
                <Tile
                  style={{
                    height: "100%",
                    borderTop: p.highlight ? "3px solid var(--cds-interactive)" : undefined,
                    background: p.highlight ? "var(--cds-layer-02)" : "var(--cds-layer-01)",
                  }}
                >
                  <Stack gap={5}>
                    <div>
                      <Heading style={{ fontSize: "1.15rem" }}>{p.name}</Heading>
                      {p.highlight && (
                        <Tag type="teal" size="sm" style={{ marginTop: "0.35rem" }}>
                          Most popular
                        </Tag>
                      )}
                    </div>
                    <div>
                      <span style={{ fontSize: "2.5rem", fontWeight: 800, lineHeight: 1 }}>{p.price}</span>
                      <span style={{ color: "var(--cds-text-secondary)", fontSize: "0.85rem", marginLeft: "0.4rem" }}>
                        {p.cadence}
                      </span>
                    </div>
                    <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6, margin: 0, flex: 1 }}>
                      {p.blurb}
                    </p>
                    <ContainedList label="" size="sm">
                      {p.features.map((f) => (
                        <ContainedListItem key={f}>{f}</ContainedListItem>
                      ))}
                    </ContainedList>
                  </Stack>
                </Tile>
            </Reveal>
          ))}
        </CardRow>
      </Section>

      <Section style={{ background: "var(--cds-layer-01)", paddingTop: "4rem", paddingBottom: "4rem" }}>
        <div style={{ maxWidth: "50rem", margin: "0 auto", paddingInline: "var(--flenq-gutter)" }}>
            <Reveal>
              <Heading style={{ textAlign: "center", marginBottom: "2rem", fontSize: "clamp(1.5rem, 3vw, 2rem)" }}>
                Pricing questions
              </Heading>
              <ContainedList label="">
                {FAQ.map((f) => (
                  <ContainedListItem key={f.q}>
                    <strong style={{ display: "block", marginBottom: "0.25rem" }}>{f.q}</strong>
                    <span style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6 }}>{f.a}</span>
                  </ContainedListItem>
                ))}
              </ContainedList>
            </Reveal>
        </div>
      </Section>

      <Section style={{ paddingTop: "4rem", paddingBottom: "4rem" }}>
        <CardRow>
          <div>
            <Stack gap={4}>
              <Code size={24} style={{ color: "var(--cds-interactive)" }} />
              <Heading style={{ fontSize: "1.05rem" }}>No surprise platform fees</Heading>
              <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6, margin: 0 }}>
                Durable waiting, retries and live tracing are included. You are never charged for a block that is waiting
                on an event.
              </p>
            </Stack>
          </div>
          <div>
            <Stack gap={4}>
              <Education size={24} style={{ color: "var(--cds-interactive)" }} />
              <Heading style={{ fontSize: "1.05rem" }}>Free for students</Heading>
              <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6, margin: 0 }}>
                Verify with a school email and get Pro free. No card required.
              </p>
            </Stack>
          </div>
          <div>
            <Stack gap={4}>
              <Money size={24} style={{ color: "var(--cds-interactive)" }} />
              <Heading style={{ fontSize: "1.05rem" }}>Procurement ready</Heading>
              <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.6, margin: 0 }}>
                Annual invoicing, purchase orders, SSO and a security review pack for Enterprise plans.
              </p>
            </Stack>
          </div>
        </CardRow>
      </Section>

      <CtaBand title="Start free. Upgrade when it works." body="Build a flow, deploy it, and only pay when real people talk to it." />
    </MarketingShell>
  );
}