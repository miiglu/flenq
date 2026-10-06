import { Grid, Column, Section, Heading, Tile, Tag, Stack } from "@carbon/react";
import { GroupSecurity, Scale, Time, DataBase, Microphone, Automatic } from "@carbon/icons-react";
import { MarketingShell, PageHero, CtaBand, CardRow } from "~/components/marketing/MarketingShell";
import { Reveal } from "~/components/landing/Reveal";

export function meta() {
  return [
    { title: "Flenq security · Credentials, isolation and audit" },
    {
      name: "description",
      content:
        "How Flenq handles security: vault-backed secrets resolved at runtime, per-conversation isolation, scoped credentials, audit trails and deployment controls.",
    },
    { property: "og:title", content: "Flenq security" },
    { property: "og:description", content: "Scoped credentials, isolated sessions, audit-ready runs." },
  ];
}

const CONTROLS = [
  {
    Icon: GroupSecurity,
    t: "Scoped credentials",
    d: "Secrets are stored in the vault and resolved at runtime for the flow owner. A flow stores a reference, never the value, so sharing a flow does not share your keys.",
  },
  {
    Icon: Scale,
    t: "Per-conversation isolation",
    d: "Every chat, call or event runs in its own isolated instance with separate state and memory. Thousands of conversations can run in parallel without seeing each other.",
  },
  {
    Icon: Time,
    t: "Durable by default",
    d: "Runs are durable: they resume after a deploy or a crash, and a waiting flow holds no compute. Nothing is lost because a process restarted.",
  },
  {
    Icon: DataBase,
    t: "Data ownership",
    d: "Bring your own database over encrypted connections. Your data stays in your database; Flenq stores only the flow graph and run history it needs to operate.",
  },
  {
    Icon: Automatic,
    t: "Retry discipline",
    d: "Retries with backoff and idempotent writes mean a retried webhook cannot double-charge or double-send. Failures name the block and the cause.",
  },
  {
    Icon: Microphone,
    t: "Voice privacy",
    d: "Voice sessions stream audio for recognition and synthesis without storing raw recordings. Transcripts are retained only as part of the run history you can delete.",
  },
];

const PRINCIPLES = [
  {
    t: "Least privilege by default",
    d: "A flow can only reach the credentials its owner scoped to it, and only the blocks on the canvas it can invoke. There is no ambient access to the account.",
  },
  {
    t: "No secret ever sits in the graph",
    d: "Saved flows contain references. Rotation is a vault operation, not a redeploy, so a compromised key can be replaced without touching the canvas.",
  },
  {
    t: "Every run is explainable",
    d: "Each block records what it received, what it returned, how long it took, and the exact error on failure. Reconstructing what happened is reading, not guessing.",
  },
];

export default function Security() {
  return (
    <MarketingShell>
      <PageHero
        eyebrow="Security"
        title="Credentials, isolation and an audit trail"
        body="Automation runs unattended, so the interesting question is not whether it works but what it can reach and what you can prove afterwards. Here is the honest answer to both."
      />

      <Section style={{ paddingTop: 0, paddingBottom: "4rem" }}>
        <CardRow>
          {CONTROLS.map((c, i) => (
            <Reveal key={c.t} delay={i * 70}>
              <Tile style={{ height: "100%" }}>
                <Stack gap={4}>
                  <c.Icon size={24} style={{ color: "var(--cds-interactive)" }} />
                  <Heading style={{ fontSize: "1.05rem" }}>{c.t}</Heading>
                  <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.9rem", lineHeight: 1.65, margin: 0 }}>{c.d}</p>
                </Stack>
              </Tile>
            </Reveal>
          ))}
        </CardRow>
      </Section>

      <Section style={{ background: "var(--cds-layer-01)", paddingTop: "4rem", paddingBottom: "4rem" }}>
        <div style={{ maxWidth: "50rem", margin: "0 auto", paddingInline: "var(--flenq-gutter)" }}>
          <Reveal>
            <Stack gap={5}>
              <Heading style={{ textAlign: "center", fontSize: "clamp(1.4rem, 3vw, 1.9rem)" }}>
                The three principles behind it
              </Heading>
              {PRINCIPLES.map((p) => (
                <div key={p.t} style={{ borderLeft: "2px solid var(--cds-interactive)", paddingLeft: "1rem" }}>
                  <Heading style={{ fontSize: "1.05rem", marginBottom: "0.35rem" }}>{p.t}</Heading>
                  <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.92rem", lineHeight: 1.65, margin: 0 }}>{p.d}</p>
                </div>
              ))}
            </Stack>
          </Reveal>
        </div>
      </Section>

      <Section style={{ paddingTop: "4rem", paddingBottom: "4rem" }}>
        <div style={{ maxWidth: "56rem", margin: "0 auto", paddingInline: "var(--flenq-gutter)" }}>
          <Tile>
            <Stack gap={4}>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                <Tag type="teal" size="sm">Security review pack</Tag>
                <Tag type="gray" size="sm">SSO / SCIM on Enterprise</Tag>
                <Tag type="gray" size="sm">Audit log of runs and changes</Tag>
              </div>
              <Heading style={{ fontSize: "1.2rem" }}>Need the full detail?</Heading>
              <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.7, margin: 0, fontSize: "0.95rem" }}>
                Enterprise plans include a security review pack covering data flow, retention, subprocessors and the
                deployment model, plus annual invoicing, SSO and a 99.9% uptime SLA with a named contact.
              </p>
            </Stack>
          </Tile>
        </div>
      </Section>

      <CtaBand title="Trust is a feature" body="Build a flow, run it, and read exactly what it did." />
    </MarketingShell>
  );
}