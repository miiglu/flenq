# Flenq — Session Summary & Context

Capture of everything locked during this planning session. This is the context that
led to the Flenq spec. Files live alongside this one:
- `spec.md` — the product/architecture spec
- `borrowed-baseline-spec.md` — the n8n condition/node baseline we adopt

---

## 1. What the session resolved

### The pivot (major)
Earlier sessions framed Flenq heavily around **WhatsApp agents** and got deep into Meta's
billing/partner mechanics. This session **pivoted**: Flenq is a **general automation
platform**, and WhatsApp is just one channel. The sustained hook was:

> **"It is not only about agents/chatbots."**

Repeatedly corrected to keep the full four-pillar product in view, not just the
conversation pillar.

### What Flenq IS (the definition)
```
The automation platform where developers build
and businesses run — with a canvas, a conversation
engine, a real browser, and a marketplace to monetise it all.
```

### The Four Differentiators
1. **Conversation Engine** — agents that talk, remember, respond in real time (not just
   silent workflows).
2. **Browser Automation as a native block** — open any site, extract, fill forms, click;
   no API, no code; a block on the canvas.
3. **Developer Marketplace** — build once, list, earn recurring revenue from every
   business that runs it (n8n forbids this; Flenq is built for it).
4. **Channel Agnostic** — web chat built-in default; WhatsApp/Telegram/Email/SMS: user
   connects their own credentials, Flenq just routes.

### Who it's for
- **Primary:** developers/automation builders doing n8n/Make/Zapier work for clients,
  with no way to monetize recurring.
- **Secondary:** businesses who hire those devs and want to own the result without being
  held hostage.

---

## 2. The business model (locked)

Shopify-style (subscriptions + ecosystem cut).

**Verified Developer Program (curated, NOT open marketplace):**
- Developers apply → screened (portfolio + technical assessment) → sign agreement →
  pick a **niche** (one developer per niche, first-come-first-served) → build on the
  canvas to Flenq standards → Flenq reviews before publishing → live in template library.
- **70/30 split** every install, forever. Flenq handles billing/support/hosting; dev
  builds + maintains quality.
- Curation prevents bloat: one agent per niche (restaurant, legal, real estate,
  healthcare, education, e-commerce, HR, finance, events, logistics).

**Flenq ships 3 internal agents first:** General Support, Lead Capture, Booking.

**Three revenue streams:**
1. Platform subscriptions (base recurring)
2. 30% cut of verified agent installs (compounds)
3. Enterprise custom builds → **Miiglu Studio** (Miiglu LTD is the company)

**Launch narrative:** "Flenq Verified Developer Program — Build once. Earn forever.
10 niche spots available." (Indie Hackers, X, Dev.to, Product Hunt, n8n community.)

---

## 3. The "like n8n" reality & the differentiator

**Honest position adopted:** the plain **automation core IS n8n-shaped** (a node/branch
canvas is shared category DNA with n8n/Zapier/Make). That is not a problem — the
differentiators live AROUND the core, not inside it.

**The real differentiator:** the **marketplace / economic model**. n8n **forbids**
commercial reuse/licensing of workflows; Flenq lets builders productize and earn 70%
recurring. This is economic + legal, not a feature a competitor can copy.
Conversation + browser + channels are *why-it's-better* features; the marketplace is
*why-it's-a-platform*.

**One-liner:** "n8n for builders who want to earn recurring, not just ship client work."

---

## 4. Verified architecture (all Cloudflare claims fact-checked June–Aug 2026)

### Cloudflare Workflows IS the automation/agent engine
- A **Workflow instance = one live copy of an agent for one business** (installed agent
  → one durable instance that lives indefinitely).
- Canvas nodes = `step`; the runtime interprets the graph JSON (see
  `borrowed-baseline-spec.md` for the node/condition grammar).
- **Reactive conversations confirmed:** `step.waitForEvent()` pauses a running instance
  and resumes on inbound event (`instance.sendEvent` / REST). Timeout 1s–**365 days**.
  Incoming chat/webhook/cron → gateway calls `sendEvent` → wakes waiting step.
- **Waiting/idle instances do NOT count toward concurrency** and **idle = no CPU =
  no billable cost** → millions of parked agents are nearly free.
- Concurrency (Paid): 50,000 running instances (waiting excluded); 300 create/sec
  (100 per workflow); steps up to 10,000 (configurable 25k); `sleep` up to 365d; 1 GB
  state/instance; unlimited step wall-clock.
- Retention of instance state: 3d (Free) / 30d (Paid).
- Pricing (billing starts Aug 10, 2026): computed on CPU ms + requests + storage +
  steps. Paid: 10M requests, 30M CPU-ms, 1 GB storage, 500k steps included/mo, then
  cheap per-unit. Idle = free.

### Browser block → Cloudflare Browser Run (NOT a VPS)
- **Browser Rendering was renamed Browser Run** (Aug 11, 2026). Headless Chrome on
  Cloudflare's network. Puppeteer + Playwright + CDP supported in Workers.
- Browser sessions persist in a **Durable Object** to avoid cold start → a browser step
  inside a Workflow calls a DO-hosted browser session.
- **The earlier "Puppeteer on VPS" assumption is withdrawn.** No VPS needed.
- The MVP's "Browser block (Puppeteer on VPS)" line → **Cloudflare Browser Run**.

### Durable Objects — narrow, real role
- Used for **browser session persistence** (documented) and optionally a lightweight
  chat ingress/session shard.
- NO longer needed to hand-build the graph-execution engine — Workflows does that.

### AI
- **"AI worker: Cloudflare Workers AI default + optional BYOK"** (chosen). AI blocks are a
  dedicated Worker. **Default = Flenq's own Cloudflare Workers AI** (flat bundled usage, no
  external key). **Optional BYOK passthrough** — user brings their own key for other
  providers (Claude / OpenAI / Gemini, etc.) via the shared credential schema. Provider is
  a schema-driven option per block/instance, not hardcoded to one vendor.

### Connectors — ONE worker per connector (chosen)
- Each channel connector = its own deployed Worker: whatsapp, gmail, email, web-chat,
  telegram, sms. Each owns its inbound surface (webhook/SSE/WS), credential secrets,
  rate handling, and provider parsing → then resumes the target installed agent via
  `instance.sendEvent()`. It does NOT run the graph.
- Shared parsing/sending logic lives in `packages/connectors`, imported by each connector
  Worker and also used by the engine for outbound blocks inside `step.do`.
- AI worker is a separate dedicated Worker (Cloudflare Workers AI default, optional BYOK).
- Outbound (sending) is done engine-side in `step.do`; connector Workers are the
  inbound/ingress boundary (+ their own UI/SSE for web chat).

### Storage
- D1 (relational: users, agents, flows, templates, subscriptions, marketplace) +
  KV (hot cache) + R2 (media/archives). Business data lives outside the Workflow engine
  (Workflows stores only current-run state). Conversation/records archived to R2.

### Data/scale principle (earlier)
- D1 ~10GB/database limit is a real constraint; solved by keeping heavy data out of D1
  (R2), generic records, archiving, sharding by org/region at threshold.

---

## 5. How Workflows maps onto the whole product (not chat-only)

Workflows is a **general durable automation runtime**. Chat is one trigger type; so are
cron/scheduler, webhook, HTTP-on-event. Evidence model used:
- **Chat agent:** `waitForEvent("customer reply")`.
- **Non-chat automation (e.g. Competitor Price Monitor):** cron/`sleepUntil` + Browser
  Run scrape + compare + email notify — **same** instance-as-live-program engine,
  **zero chat**, identical idle-free / per-action-billing scale mechanics.

**Resolution of "dynamic canvas vs linear workflow":**
- The canvas graph is **data (JSON)**, not code. Stored in D1 as `flow_graph`.
- At runtime an **interpreter** walks the graph: reads node config → dispatches to the
  right executor (AI/browser/http/logic/data) → follows the edge a condition selects.
- Each node wrapped in Workflows `step.do` = durable + retryable; branch results
  journaled.
- **UI dynamism** lives in React Flow + the interpreter, not in Workflows. Editing the
  canvas = editing the graph JSON; the running instance re-reads it at loop boundaries.
- **User-specific config** = each installed instance carries its own `config`
  (bindings + values) in its params/D1 row; `{{step.<id>.<field>}}` bindings let users
  point at prior outputs. Same published agent, different config per customer.

---

## 6. Baseline borrowed (see borrowed-baseline-spec.md)

We don't rack the automation core from scratch. n8n (MIT, OSS) is the proven baseline;
we borrow its **shape** (node-declaration model, property types, condition grammar,
operator set, true/false branch outputs, code-node escape hatch) and implement it in
our stack (React Flow + TS + Cloudflare + **IBM Carbon UI**). We do NOT fork n8n code
or engine.

Key extracted facts (from source):
- Block = declaration (inputs/outputs/outputNames/properties); editor + interpreter
  consume the same declaration.
- IF condition schema: `{ options, conditions:[{leftValue, operator{type,operation},
  rightValue}], combinator:'and'|'or' }`.
- Operator set per type (string/number/dateTime/boolean/array) — see baseline doc.
- **We provide primitives; the user declares operands via the UI.** Same as n8n/Zapier/Make.
- Ship a Code/expression block as the power-user escape hatch.

---

## 7. Build order (as given, for reference)
1. Auth, dashboard, DB schema (D1)
2. Canvas UI (React Flow + IBM Carbon on CF Pages)
3. Workflow engine (Cloudflare Workflows + Durable Objects for browser sessions)
4. AI blocks (Workers AI default + optional BYOK)
5. Web chat widget
6. Browser block (Cloudflare Browser Run)
7. WhatsApp + Gmail connectors (BYO creds / OAuth)
8. Billing (Flutterwave)
9. Testing + internal beta
10. First developers onboarded

Marketplace (Verified Developer Program) = Year 1; Flenq builds 3 internal agents first.

---

## 8. Baselines borrowed (both DONE — see borrowed-baseline-spec.md)

**n8n (MIT)** — automation core baseline (Part 1 of borrowed-baseline-spec.md):
node-declaration model, property types, IF condition grammar + operator set,
true/false branch outputs, code-node escape hatch.

**Langflow (Apache-2.0)** — conversation-pillar baseline (Part 2 of
borrowed-baseline-spec.md): first-class ChatInput/ChatOutput interface nodes,
session-scoped Message model, lazy dependency-driven vertex build, INACTIVE-branch
pruning + memoization, parameter-bound edges (edge → named input), structured state,
durable checkpoint/resume, streaming via stream_url.

**Formula:** Flenq = n8n's automation shape + Langflow's conversation shape + Cloudflare
Browser Run + verified marketplace, on Cloudflare + React.

## 9. Connector research (DONE — new spec §9, §11)
- **Billing switched: LemonSqueezy → Flutterwave.** Two flow model (locked, spec §11):
  - **Flenq's own platform subscription** = Flutterwave **Payment Plan**, 100% Flenq,
    no split.
  - **Marketplace 70/30** = **recurring (the flagship model): dev earns 70% of the
    subscription every month for as long as the business stays subscribed — this recurring
    income is the core draw that makes developers publish on Flenq.** Mechanism = Flenq-ledger
    (D1) + monthly Bulk Transfer, because Verified Flutterwave **cannot split
    subscription/recurring charges** (help center: "You can't split payments for
    subscription payments or donations"; the Payment-Plan API carries no `subaccounts`
    split). So Flenq collects the full recurring amount, devs' 70% tracked in a D1 ledger,
    paid via Bulk Transfer monthly. Adoption risk to manage: devs must trust Flenq to remit
    monthly (see spec §11 developer-trust note). Single charges CAN split via `subaccounts`
    (percentage 0.30), if offered later.
  - Chargebacks log against Flenq (aggregator) → matches verified-developer vetting.
- **Connectors all behind BYOK; none make Flenq the billing party.** Verified against
  current provider docs (spec §9.1–9.8): Web chat/HTTP/webhook/scheduler (in-house),
  WhatsApp (Meta Cloud API; user token; status-webhook noise must be filtered at the
  Worker; per-message 2026 pricing charged to user), Gmail (**user just clicks "Connect
  Gmail" — platform-owned intermediary model, like Zapier/n8n Cloud; Flenq owns the
  verified Google app; scope choice `gmail.modify` keeps it on the free no-CASA track**;
  must be published+verified or refresh tokens die in 7 days), Email (SMTP via
  nodemailer + API providers, universal credential field), Browser (Cloudflare Browser
  Run, Puppeteer/Playwright binding + full CDP + WebMCP, sessions in a DO, concurrency up
  to 120/account, **AI extraction JSON endpoint + autonomous agents via Playwright
  MCP/Stagehand**), Telegram (webhook not long-polling on serverless; later), SMS (Twilio
  BYOK, compliance on user; later).
- **AI Worker + BYOK security — RESOLVED (verified, new spec §5.6).** Architecture:
  dedicated AI worker → **Cloudflare AI Gateway** as the unified control plane across
  providers (Workers AI default + Anthropic/Claude, Google/Gemini, OpenAI, Replicate).
  - **Default = Workers AI** (Flenq's own runtime, `env.AI.run()`, open models Llama /
    GPT-OSS / Qwen / Gemma / Mistral; free 10k Neurons/day then $0.011/1k).
  - **BYOK = AI Gateway "Store Keys"** — provider keys stored once in **Secrets Store**
    (encrypted, account-level, never viewable), never in the request path; per-key
    rotation, aliases, rate/budget limits.
  - **Per-user isolation:** each user's key = its own Secrets Store secret keyed
    `{user_id}_{provider}`, resolved server-side via `env.<BINDING>.get()`. Raw keys
    NEVER in D1/KV/R2 or client code. AI worker is the sole model-call egress.
  - **Remaining build detail:** Secrets Store vs gateway-native BYOK (equivalent paths);
    per-tenant rate-limit budgets.
- **Still open/resolved:** Gmail OAuth = user just authorizes (platform-owned verified
  app, launch checklist item — no longer a design decision); the one build choice is
  exact scope (`gmail.modify` vs restricted) to control CASA/verification cost. All other
  open items are minor build-time choices (Secrets Store vs gateway BYOK, bulk-transfer
  scheduling/idempotency/FX, per-tenant rate budgets).

## 10. Inbound queue decision (DONE — new spec §5.3)
- **Question answered: "where does the queue stay" with one Worker per connector.**
  Answer: **Cloudflare Queues, decoupled BETWEEN the connector Worker and the engine.**
- Producer (connector Worker, per channel) → Cloudflare Queue → consumer → engine
  (`sendEvent`/binding resumes the installed agent's Workflow instance).
- **Verified:** a Worker can trigger Workflows from a `queue` consumer handler, so the
  consumer itself resumes the instance. Queues = at-least-once, batching, retries,
  retention 4–14 days, delays, concurrency + explicit ack, DLQ.
- **Why needed even though waitForEvent/sendEvent works direct:** burst-buffer spikes,
  rate-limit/throttle per tenant, guaranteed delivery + retry (don't lose messages if the
  instance is busy/restarting), and fast provider ack (webhook gets 200 immediately, work
  deferred).
- **Topology decision at build:** per-channel queues (aligns with one-Worker-per-connector)
  vs one shared queue. Because delivery is at-least-once, consumer/engine must dedupe by
  message/event id (idempotency) or an agent could double-respond.
- Spec renumbered: §5.3=queue, §5.4=engine, §5.5=browser, §5.6=AI, §5.7=data, §5.8=scale.

---

## CONTINUE HERE — handoff for a fresh chat (generated 2026-08-28)

**Product:** Flenq — "The automation platform where developers build and businesses
run — with a canvas, a conversation engine, a real browser, and a marketplace to
monetise it all." No-code automation platform (canvas + conversation engine + native
browser block + curated developer marketplace) on Cloudflare. Lowercase "flenq".

**Stack (locked):** React Flow canvas + IBM Carbon (`@carbon/react`) + TypeScript +
Cloudflare (Workflows, Durable Objects, Browser Run, D1, KV, R2, Queues).

**Architecture (locked):** Workflows = engine (1 instance = 1 agent;
`step.waitForEvent()`/`sendEvent`; queue consumer resumes instances). Browser Run =
browser block (no VPS). ONE Worker per connector. AI = dedicated Worker → AI Gateway →
Workers AI default + optional BYOK (Claude/OpenAI/Gemini) via Secrets Store. Billing =
Flutterwave. Inbound connector → Cloudflare Queue → consumer → `sendEvent()`.

**Connectors:** web-chat, whatsapp, gmail, email, telegram, sms + native AI + native
Browser = 11 total.

**Business model (locked):** Verified Developer Program (curated, NOT open). 70/30
split forever. Ship 3 revenue streams → **Miiglu Studio / Miiglu LTD**.

**Billing (locked in this session, spec §11):** two flows.
- Flenq's own subscription = Flutterwave Payment Plan, 100% Flenq, no split.
- Marketplace 70/30 = **recurring**: business subscribes monthly; dev earns 70% every
  month (the core draw for devs). Mechanism = Flenq-ledger (D1) + monthly Flutterwave
  Bulk Transfer, because Flutterwave cannot split subscription/recurring charges
  (verified). Adoption risk: devs must trust Flenq to remit monthly → mitigations in
  spec §11.

**Gmail (locked in this session, spec §12):** users just click "Connect Gmail" and
authorize (platform-owned intermediary model, like Zapier/n8n Cloud). Flenq owns +
verifies its Google app (must be In production or 7-day token expiry). Scope lever:
use `gmail.modify` to stay on the free no-CASA track; avoid restricted scopes +
server-side mail storage (triggers paid CASA Tier 2 ~$540–1000 + annual).

**AI (locked):** dedicated AI Worker in front of Cloudflare AI Gateway; default =
Workers AI (bundled, `env.AI.run()`, open models); optional BYOK passthrough via
Gateway "Store Keys" → Secrets Store keyed `{user_id}_{provider}`, never in
D1/KV/R2/client. AI worker = sole model-call egress. Provider/model is schema-driven,
not hardcoded.

**Open items now = Flenq-internal launch setup + minor build choices (all verified,
none blocking design):**
1. Flutterwave seller setup, Payment Plans, dev payout beneficiaries, OAuth verification.
2. Gmail exact scope choice (`gmail.modify` vs restricted) at connector build.
3. Secrets Store vs gateway-native BYOK (AI keys) — equivalent paths.
4. Bulk transfer scheduling + idempotency + FX for cross-border dev payouts.
5. Per-tenant AI rate-limit budgets.
6. Queue topology at build: per-channel vs shared; dedupe on message id.

**Docs:**
- `/home/kazeem/flenq/spec.md` — main spec (§5 architecture, §9 connectors, §11 billing,
  §12 open items/resolved).
- `/home/kazeem/flenq/session-summary.md` — full session log & this handoff.
- `/home/kazeem/flenq/borrowed-baseline-spec.md` — n8n (Part 1) + Langflow (Part 2).

**Next best move:** start implementation. Recommended first slice: scaffold the
monorepo (apps/web = React Flow + Carbon canvas; apps/engine = Cloudflare
Workflows/DO; workers per connector; apps/ai), then implement the canvas node model +
first native connectors. Or continue any open item above.
