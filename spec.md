# Flenq — Product & Architecture Spec

> Status: planning / pre-implementation. All Cloudflare facts verified against
> official docs (June–August 2026). Business model locked this session.

---

## 1. What Flenq Is

```
The automation platform where developers build
and businesses run — with a canvas, a conversation
engine, a real browser, and a marketplace to monetise it all.
```

Flenq is a **general automation platform** (n8n-class core) with three differentiators
layered around it: a **conversation engine**, **native browser automation**, and a
**developer marketplace**. It is NOT a WhatsApp product — WhatsApp is one optional
channel.

### The Four Things That Make It Different
1. **Conversation Engine** — agents that talk, remember, and respond in real time.
   End-user layer built in, not just silent background workflows.
2. **Browser Automation as a Native Block** — open any website, extract data, fill
   forms, click buttons; no API needed; a block on the canvas.
3. **Developer Marketplace** — build an agent once, list it, earn recurring revenue
   from every business that runs it. (n8n forbids this; Flenq is built for it.)
4. **Channel Agnostic** — web chat built-in by default; WhatsApp, Telegram, Email, SMS:
   the user connects their own credentials; Flenq just routes.

### Who It's For
- **Primary:** developers and automation builders currently doing n8n/Make/Zapier work
  for clients, with no way to monetize it recurringly.
- **Secondary:** businesses who hire those developers and want to own and manage the
  result without being held hostage.

---

## 2. Positioning

| | Flenq |
|---|---|
| Tagline | Automate anything. |
| Sub | Build agents with a canvas. Deploy to any channel. Sell on the marketplace. |
| vs Zapier | More powerful, conversation-native |
| vs n8n | No server drama, commercially licensable (marketplace) |
| vs Botpress | Automation + conversation, not just bots |
| vs Lindy | Browser automation + marketplace |

**Honest category reality:** the plain automation core is n8n-shaped (shared DNA with
n8n/Zapier/Make). The **differentiator is the marketplace** — an economic/legal moat
(n8n forbids commercial reuse), not a feature.
**One-liner:** "n8n for builders who want to earn recurring, not just ship client work."

---

## 3. Business Model

Shopify-style: subscriptions + ecosystem cut.

### Marketplace = Curated "Verified Developer Program" (NOT open)
- Developers apply → screened (portfolio + technical assessment) → sign developer
  agreement → select a **niche** (first-come-first-served, **one developer per niche**)
  → build on the Flenq canvas to Flenq standards → **Flenq reviews before publish** →
  live in the template library.
- **70/30 split** (developer/Flenq) on every install, recurring, forever. Flenq handles
  billing, support, hosting.
- Curation avoids bloat: 1 agent per niche, premium pricing, no race to the bottom.
- **10 niches:** Restaurant & Food, Legal & Professional, Real Estate, Healthcare &
  Wellness, Education & Training, E-commerce & Retail, HR & Recruitment, Finance &
  Accounting, Events & Hospitality, Logistics & Delivery.

### Flenq's internal agents first (before any developer)
1. General Support Agent — any business, web chat
2. Lead Capture Agent — qualifies leads
3. Booking Agent — appointments

### Revenue streams
1. **Platform subscriptions** — base recurring
2. **30% cut** of verified agent installs — compounds over time
3. **Enterprise custom builds** — Miiglu Studio (Miiglu LTD)

### Go-to-market (Verified Developer Program)
"Flenq Verified Developer Program — Build once. Earn forever. 10 niche spots available."
Post on Indie Hackers, X/Twitter dev community, Dev.to, Product Hunt, n8n community.
Scarcity of niche spots drives urgency; quality self-selects.

---

## 4. MVP Scope

### Core (MVP)
- **UI = IBM Carbon (`@carbon/react`)** design system across all surfaces
  (lowercase Flenq wordmark; dashboard, canvas inspector, marketplace, docs)
- Auth + dashboard
- Agent canvas (React Flow, styled with Carbon)
- Workflow engine (**Cloudflare Workflows** + Durable Objects for browser sessions)
- AI blocks (multi-provider; **default = Cloudflare Workers AI**, optional BYOK —
  understand, generate, reason)
- Logic blocks (if/else, wait, loop)
- Data blocks (store, query)
- Web chat widget (default channel, zero friction)
- HTTP Request block (connects any API)
- Browser block (**Cloudflare Browser Run** — NOT a VPS)
- Webhook trigger
- Scheduler trigger
- WhatsApp connector (user brings own API key / credentials)
- Gmail connector (OAuth)
- Flenq billing (Flutterwave)

### Marketplace (Phase 2 / Year 1)
- Verified Developer Program (screened devs, one per niche)
- Agent listing + publishing (Flenq-reviewed)
- Revenue split engine (70/30)
- Agent/template store
- Developer profiles

### Explicitly NOT MVP
- Payment connectors
- Telegram/SMS connectors
- Team collaboration
- Custom domains

---

## 5. Architecture

### 5.1 Platform map (Cloudflare)
```
┌───────────────────────────────────────────────────────────────┐
│ FRONTEND — Cloudflare Pages + Vite + React (Carbon)           │
│ Dashboard · Canvas (React Flow) · Marketplace · Docs          │
├───────────────────────────────────────────────────────────────┤
│ CONNECTORS — one Worker per channel (BYO creds)  [ingress]    │
│ whatsapp · gmail · email · web-chat · telegram · sms          │
│ + native: Browser (Run) · AI (Workers AI, BYOK optional)      │
├───────────────────────────────────────────────────────────────┤
│ QUEUE — Cloudflare Queues  [decouple/buffer/retry/DLQ]        │
│ inbound → consumer → sends to engine (per-channel queues)     │
├───────────────────────────────────────────────────────────────┤
│ API LAYER — Workers (per-resource)                            │
│ auth · agents · flows · templates · marketplace · billing     │
├───────────────────────────────────────────────────────────────┤
│ ENGINE — Cloudflare Workflows (per installed agent)           │
│ interprets flow_graph · durable · retryable · waits           │
│ └─ Browser Run (AI agent + extract) → DO                      │
├───────────────────────────────────────────────────────────────┤
│ DATA — D1 (relational) · KV (hot cache) · R2 (archives)       │
└───────────────────────────────────────────────────────────────┘
```

### 5.2 One Worker per connector (channel isolation)
- **Each channel connector is its own deployed Worker**: `whatsapp`, `gmail`, `email`,
  `web-chat`, `telegram`, `sms`. A single account-level Worker `api/connectors/`
  deploys multiple connector workers via one `wrangler.jsonc` ([name]/entry per worker).
- **Why per-connector:** each channel owns its own inbound surface (webhook/SSE/WebSocket
  endpoint), credential secret namespace, rate/quota handling, and provider-specific
  parsing — isolated, independently scoped, and independently scaled/deployed.
- **Flow:** channel Worker receives inbound (e.g. WhatsApp webhook) → filters/parses →
  **publishes to a Cloudflare Queue** and immediately acks the provider (`200`) → the
  queue's consumer resumes/triggers the target installed agent's Workflow instance via
  `sendEvent()`/binding. The channel Worker does NOT run the graph and stays fast +
  stateless.
- **Shared logic** (provider parsing, credential helpers, message→engine payload) lives
  in `packages/connectors` and is imported by each connector Worker. **Sending** (outbound
  blocks) is done by the engine inside a `step.do` using the same shared package — the
  channel Workers are the inbound/ingress boundary.
- **AI worker** is a separate dedicated Worker (see §5.6): Cloudflare Workers AI by
  default, optional BYOK passthrough.

### 5.3 Inbound queue = Cloudflare Queues (decouples ingress from the engine)
**The queue lives between the connector Worker and the engine — it buffers inbound
before it reaches the installed agent's Workflow instance.** It is NOT inside the
connector Worker (which must stay fast to ack the provider) and NOT inside the engine
(which processes messages one at a time in `step.do`).

Producer → Cloudflare Queue → consumer → engine Workflow.

- **Why a queue at all:** the reactive path `waitForEvent`+`sendEvent` needs no queue for
  a single message, but the queue adds durability + backpressure for real-world load:
  - **Burst buffering / spike absorption** — a viral campaign or a busy noon hour can
    spike inbound far faster than an instance's `step.do` can process.
  - **Rate limiting / throttle** — pace how fast we feed the engine (per tenant), so one
    busy business can't starve the platform's concurrency budget.
  - **Guaranteed delivery + retry** — at-least-once; if `sendEvent` fails or the instance
    is mid-restart, the message retries instead of being lost. Configurable `max_retries`,
    `retry_delay`, and a **dead-letter queue** for poison messages.
  - **Fast provider ack** — providers (Meta, Twilio, etc.) expect an early 200 and may
    retry on timeout; we ack immediately after enqueue and defer processing work.
- **Verified integration:** a Worker can trigger Workflows **from a Queue consumer handler**
  (`queue` handler → Workflow binding) — so the consumer itself resumes the agent instance.
- **Queue topology (decide at build):** either one shared `inbound` queue for all channels
  (simpler), or per-channel queues (isolation + per-channel retry/DLQ). Given one Worker
  per connector, per-channel queues align naturally.
- **Guarantees:** at-least-once delivery; batching (`max_batch_size`/`max_batch_timeout`),
  retention 4–14 days, delays up to 24h, consumer concurrency + explicit `ack()`.
- **Idempotency:** since delivery is at-least-once, the consumer/engine must dedupe by a
  message/event id (see §9.1 webhook idempotency keys) or an agent could double-respond.

### 5.4 Engine: Cloudflare Workflows = the agent/automation runtime
- **1 Workflow instance = 1 live installed agent** (per business). It lives indefinitely.
- Canvas graph is **data (JSON in D1)**, interpreted at runtime.
- Reactive/inbound: `step.waitForEvent()` (1s–365d timeout) + `instance.sendEvent()` /
  REST → chat replies, webhooks, external triggers resume a waiting instance.
- Cron/scheduler: `event.schedule` / `sleepUntil` → non-chat automations.
- **Idle/waiting instances don't count toward concurrency and cost no compute** →
  thousands of parked agents ≈ free.
- DO is used for **browser session persistence** + optional chat ingress, NOT as the
  graph engine.

### 5.5 Browser: Cloudflare Browser Run (renamed from Browser Rendering)
- Headless Chrome on Cloudflare's network; Puppeteer/Playwright/CDP in Workers.
- Sessions persist in a DO → browser step inside a Workflow calls a DO-hosted session.
- **No external VPS.**

### 5.6 AI (verified against Workers AI + AI Gateway + Secrets Store docs)
- **AI worker = dedicated Worker in front of** a unified AI gateway (**Cloudflare AI
  Gateway**). Gateway is the single control plane across providers — **Workers AI
  (default), Anthropic/Claude, Google Gemini, OpenAI, Replicate** — and gives us analytics,
  logging, caching, rate limiting, request retries, and model fallback for free.
- **Default = Cloudflare Workers AI** (Flenq's own runtime, no external key): `env.AI.run()`
  over HTTP on Cloudflare's edge GPUs. Open models (Llama, GPT-OSS, Qwen, Gemma, Mistral).
  Cost: free 10,000 **Neurons/day**, then $0.011 / 1,000 Neurons (per-model neuron price
  published in $/M tokens) — a cheap flat bundled default for Flenq.
- **Optional BYOK passthrough = AI Gateway "Store Keys" (verified):** user's provider key
  (Claude / Gemini / OpenAI, etc.) is written once to **Cloudflare Secrets Store**
  (encrypted, account-level, never viewable again) and referenced by the gateway config.
  Keys never travel in the request path; the app authenticates to the gateway instead.
  Supports per-user key rotation, multiple keys per provider (aliases), and per-key
  rate/budget limits.
- **Multi-tenant key isolation (Flenq pattern):** each user's provider key is its own
  Secrets Store secret keyed by `{user_id}_{provider}`; the AI worker binds its Secrets
  Store entry and calls `await env.<BINDING>.get()` at request time. Storage for BYOK
  keys is account-level Secrets Store, NOT D1 (D1 must never hold raw keys).
- **Security rules (locked):**
  - Raw API keys never stored in D1/KV/R2 or in client-side code; only in Secrets Store
    (or AI Gateway BYOK which wraps Secrets Store).
  - Secrets Store binding `get()` happens inside the Worker/server side only; keys never
    reach the browser.
  - AI worker is the sole egress point for model calls (other Workers call the AI worker,
    not providers directly) — consistent with "one Worker per connector".
  - Rate limiting via AI Gateway + Workflows concurrency guards per tenant.
- **Block surface:** understand / generate / reason. Provider/model is a schema-driven
  per-block/per-instance option; default resolves to Workers AI, override = user's BYOK
  provider.

### 5.7 Data model (D1)
- `users` / `developers` — auth, roles, profiles
- `agents` — agent *definition* (canvas graph JSON + default config)
- `instances` — an installed/running agent per business (`flow_graph`, `config`,
  `active`)
- `templates` — published library items (internal + verified dev agents)
- `subscriptions` / `billing_sessions` — Flutterwave
- `marketplace_sales` / `royalty_ledger` — 70/30 split (Year 1)
- Generic `records` + archive to R2; keep heavy data out of D1 (see scale).

### 5.8 Scale mechanics (verified)
- Workflows concurrency (Paid): 50,000 running instances (waiting excluded); idle = no
  CPU = no cost; pay only per actual step/action.
- 1 installed agent = 1 durable instance; margin ≈ 100% because billing grows with
  actual usage, not installs → marketplace compounding is profitable at scale.
- D1 ~10GB/database limit: keep conversations/media out of D1 (R2), small generic
  records, archive, shard at threshold.

---

## 6. Dynamic Canvas → Durable Execution (the resolution)

- Canvas (React Flow) edits a **graph JSON** (`flow_graph`) — nodes + edges.
- Runtime **interpreter** walks the graph: reads each node's config → dispatches to the
  right executor → follows the edge a condition selects.
- Each node wrapped in Workflows `step.do` → durable, retryable, branch results
  journaled; restarts resume from the last completed step.
- Edits go live at loop boundaries without killing the instance (re-read graph JSON).
- **Condition grammar / node model:** see `borrowed-baseline-spec.md` (n8n baseline).

---

## 7. Build Order
| Weeks | Work |
|---|---|
| 1–2 | Auth, dashboard, D1 schema |
| 3–4 | Canvas UI (React Flow on CF Pages) |
| 5–6 | Workflow engine (Cloudflare Workflows + DO for browser sessions) |
| 7–8 | AI blocks (Workers AI default + optional BYOK) |
| 9 | Web chat widget |
| 10 | Browser block (Cloudflare Browser Run) |
| 11 | WhatsApp + Gmail connectors |
| 12 | Billing (Flutterwave) |
| 13–14 | Testing + internal beta |
| 15–16 | First developers onboarded |

---

## 8. Repo Layout (pnpm monorepo)
```
flenq/
├── apps/
│   ├── web/          # Dashboard + Canvas (React Flow) + Pages
│   │                 #   UI: IBM Carbon (@carbon/react)
│   ├── api/          # account-level Workers (auth, agents, flows, marketplace, billing)
│   ├── connectors/   # ONE WORKER PER CONNECTOR (BYO creds, inbound boundary)
│   │   ├── whatsapp/ # inbound webhook → filter statuses → sendEvent()
│   │   ├── gmail/    # Pub/Sub push → sendEvent()
│   │   ├── email/    # SMTP/API outbound; inbound later
│   │   ├── web-chat/ # WebSocket/SSE → sendEvent()
│   │   ├── telegram/ # (later) webhook → sendEvent()
│   │   └── sms/      # (later) Twilio webhook → sendEvent()
│   ├── ai/           # dedicated AI worker (Workers AI + AI Gateway BYOK) |
│   └── # (no VPS app; browser runs inside Cloudflare — Browser Run)
├── packages/
│   ├── shared/       # Block-declaration schema, D1 schema, types
│   ├── engine/       # graph interpreter (consumes flow_graph)
│   └── connectors/   # shared connector logic imported by each connector Worker
│                     #   + used by engine for outbound blocks inside step.do
└── wrangler.jsonc    # Cloudflare config
```

---

## 9. Connectors (verified against current provider docs)

All channel connectors are **BYOK (bring your own key)**: the business connects their
own credentials; Flenq just routes. **No connector makes Flenq the billing party** for
channel consumption — the user's own credentials are billed directly to them.
Flenq's own revenue is: platform subscription + Flutterwave processing + 30% marketplace
cut (see §3, §11).

**Each channel connector = its own deployed Worker** (see §5.2 — one Worker per
connector). Each channel Worker owns its inbound surface (webhook/SSE/WebSocket),
credential secrets, rate handling, and provider parsing, then resumes the relevant
installed agent via `instance.sendEvent()`. Shared parsing/sending logic is imported
from `packages/connectors`.

### 9.1 In-house (built by Flenq, no external dependency)
- **Web chat widget** — Flenq's own; default channel, zero friction. Renders via CF
  Pages/Workers; realtime over WebSocket/SSE; uses Carbon. This is the conversation
  engine's built-in channel.
- **HTTP Request block** — plain `fetch()` from a Worker. Covers "connects any API"
  and the "connect your own SaaS/hosted polls" for time-series/APIs. Verify SSL, handle
  streaming/responses, set timeouts.
- **Webhook trigger** — an HTTP endpoint on a Worker. Inbound JSON → resumes a waiting
  Workflow instance via `instance.sendEvent()`. Handles duplicates/idempotency keys.
- **Scheduler trigger** — Workflows `event.schedule` (cron).

### 9.2 WhatsApp connector (BYOK — user's own Meta Cloud API)
Meta **deprecated the On-Premise API**; all integrations must use the **Cloud API**.
The user brings their own Meta app token (direct Cloud API) — Flenq never becomes the
billing party for Meta's per-message fees.
- **Auth:** `accessToken` (Meta permanent token) + `phoneNumberId` + WABA id, stored
  per-instance in Workers Secrets.
- **Inbound:** Meta sends webhooks to a Worker endpoint. Must respond:
  - `GET` → webhook verification (`hub.mode=subscribe`, `hub.verify_token`,
    `hub.challenge`).
  - `POST` → payloads contain **both real messages AND status updates** (sent →
    delivered → read). **Filter: forward only `value.messages`; ack (`200`) and drop
    statuses** — otherwise status noise floods the engine (n8n experience: 60–80% of
    executions are status noise). Do this in the Worker before resuming the agent.
- **Outbound:** `POST graph.facebook.com/vXX/<PHONE_NUMBER_ID>/messages` with the token.
  Free-form text/quick replies allowed inside the 24h customer-service window;
  **outside it you must use a pre-approved template**.
- **Billing reality (2026):** per-message pricing since Jul 2025. User-initiated
  (service) conversations = free; **AI replies and in-window utility messages become
  chargeable (Aug + Oct 2026)**. These are charged to the *user's* Meta account — Flenq
  just routes. Pass-through/passthrough is not Flenq's cost.
- No BSP needed — users can connect direct (Meta Developer → create app → add WhatsApp
  product → connect WABA → copy token). BSPs (e.g. Twilio, 360dialog) are optional for
  users who prefer onboarding help; Flenq supports the raw Cloud API token.

### 9.3 Gmail connector (BYOK — user's own OAuth consent)
- The user connects their own Google account via OAuth 2.0 web-server flow; Flenq holds
  their refresh token in Secrets and refreshes automatically.
- **Scopes:** `gmail.send` (send only) and/or `gmail.readonly`/`gmail.modify` (read +
  mark read/threads) as configured. Use minimal scopes.
- **Critical gotcha:** refresh tokens from a Google app in **"Testing" status expire
  after 7 days**, and there's a 150-cap across clients. For Flenq to offer users a
  working BYOK OAuth app, Flenq's own Google Cloud OAuth project must be **published +
  verified** (this is a launch checklist item), otherwise tokens die in a week.
- **Outbound:** send via `gmail.users.messages.send` (RFC822 raw message).
- **Inbound trigger:** Gmail push notification via a Pub/Sub topic + push endpoint, or
  periodic `users.messages.list` polling. Push (Pub/Sub → Worker webhook) is preferred.

### 9.4 Email connector (BYOK — SMTP or email API)
Beyond Gmail, support generic SMTP + API providers so users aren't locked to Gmail.
- **SMTP (BYOK):** user supplies host/port/user/pass (or app password). Build with
  `nodemailer` — plug the user's SMTP server. Works with Gmail (`smtp.gmail.com:587`),
  Outlook, SendGrid SMTP, Resend SMTP, etc.
- **API option (BYOK):** Resend / Mailgun / Postmark / SendGrid API keys, per-provider
  block, one HTTP call from a Worker.
- **Design:** implement the Email connector as an **operation block** (Send Email /
  Read Email) with a credential field that accepts EITHER "SMTP credentials" OR "API key
  + provider", both resolved from the user's instance config at runtime.

### 9.5 Browser connector (Cloudflare Browser Run — native block)
Confirmed current, no VPS:
- **Integration methods:** Worker binding (`puppeteer.launch(env.MYBROWSER)` /
  `@cloudflare/puppeteer` v1.1.0 based on Puppeteer 22.13.1, or `@cloudflare/playwright`)
  OR REST API. Full **CDP support** now (Apr 2026) — any CDP client can connect.
  WebMCP supported (2026).
- **Quick Actions** (browser binding, `compatibility_date >= 2026-03-24`):
  screenshot, PDF, fetch-HTML, crawl (with structured JSON output).
- **AI-powered data extraction** — a native **JSON endpoint / quick action** that takes a
  natural-language prompt and returns structured JSON (no manual selectors). This is
  "browser AI": point it at a page, ask it to extract, get typed data.
- **Autonomous AI agents (agentic browsing)** — build agents that navigate websites and
  complete tasks via **Playwright MCP** or **Stagehand** (Cloudflare's supported AI agent
  browser library). Lets users say "log in, fill the form, submit, and return the result"
  instead of scripting each step.
- **Sessions:** persist via a Durable Object (per spec §5.5/§8) for stateful automation
  within a Workflow `step.do` — and reused across agent turns.
- **Limits (Workers Paid):** defaults increased — concurrent browsers up to **120/account**
  (from 30); REST rate ~600 req/min. Pay only for browser time used.
- **Fit with Flenq:** this makes the browser block not just "automation" but an
  AI-driven web block — pairs natively with the AI connector (understand) inside the same
  canvas. (Caveat: Browser Run is designed for compliant/agent use, not stealth scraper
  bypass — no CAPTCHA solving / bot-detection bypass.)

### 9.6 Telegram connector (BYOK — later, not MVP)
- User creates a bot via BotFather, brings their `botToken`. Two update modes:
  - **Webhook** (`setWebhook`) → Worker HTTP endpoint, POST JSON; validate via
    `X-Telegram-Bot-Api-Secret-Token`. Recommended for production, serverless-friendly.
  - **Long polling** (`getUpdates`) — NOT viable on serverless (holds a connection);
    requires a persistent process. For Flenq, use webhook.
- Outbound: `POST api.telegram.org/bot<token>/sendMessage`.

### 9.7 SMS connector (BYOK — later, not MVP)
- User brings their own Twilio (or Vonage/Telnyx) Account SID + Auth Token + phone number.
- Send: `messages.create` POST to Twilio REST (`/2010-04-01`). Receive: Twilio webhooks
  on a Worker endpoint.
- **Compliance is the user's** (A2P 10DLC, toll-free verification, TCPA/GDPR, opt-outs) —
  Flenq just routes via the user's number. Honoring STOP/opt-out is on the user's setup.

### 9.8 AI connector (Workers AI default + BYOK — native block)
- **A connector like any other**, but native (no external account). Block options:
  understand / generate / reason.
- **Default = Cloudflare Workers AI** binding on the dedicated AI Worker — Flenq's own
  runtime, flat bundled usage, no external key.
- **Optional BYOK passthrough** for other providers (Claude / OpenAI / Gemini, etc.) via
  the shared credential schema; user's key resolved from instance config at runtime.
- Provider/model is a schema-driven option per block/instance, not hardcoded to one vendor.

### 9.9 Connector summary table

| Connector | Status | Auth (all BYOK) | Inbound | Outbound |
|---|---|---|---|---|
| Web chat | MVP | Flenq in-house | WS/SSE to Worker | Worker |
| HTTP Request | MVP | user URL/headers | — | `fetch()` |
| Webhook trigger | MVP | URL token | HTTP JSON | → workflow |
| Scheduler | MVP | — | cron | → workflow |
| **WhatsApp** | MVP | Meta token (Cloud API) | webhook | Graph API |
| **Gmail** | MVP | OAuth 2.0 (user consent) | Pub/Sub push or poll | Gmail API |
| **Email (SMTP/API)** | MVP (recommended add) | SMTP creds or API key | — | nodemailer/API |
| **Browser (Run)** | MVP | CF binding | — | CDP/Puppeteer + **AI extraction / agent (Stagehand/MCP)** |
| **AI (Workers AI)** | MVP | Workers AI default / optional BYOK | — | model call |
| Telegram | Later | BotFather token | webhook | Bot API |
| SMS (Twilio) | Later | Twilio SID + token | webhook | REST API |

---

## 10. Borrowed Baselines (see borrowed-baseline-spec.md)
- **n8n (MIT)** — automation core: node-declaration model, property types, IF condition
  grammar + operator set, branch outputs, code-node escape hatch.
- **Langflow (Apache-2.0)** — conversation pillar: first-class ChatInput/ChatOutput
  nodes, session-scoped Message, lazy build, param-bound edges, structured state,
  checkpoint/resume, streaming.

## 11. Billing (Flutterwave) + 70/30 split
**Verified against Flutterwave docs (split payments, payment plans, bulk transfers).**

### Two separate revenue flows
- **Flenq's own platform subscription** — business pays Flenq monthly to use Flenq. This
  is **100% Flenq's money, NO split**. Implemented as a Flutterwave **Payment Plan**
  (recurring, card-only) on Flenq's merchant account. Not affected by any split limits.
- **Marketplace agents** — business subscribes **monthly** to a *developer's* agent.
  This is the **70/30 split** (dev 70%, Flenq 30%), and it is **recurring every month
  for as long as the business stays subscribed** — the developer earns ongoing recurring
  income, which is the core reason they publish on Flenq.
  - **Mechanism (locked): recurring → Flenq-ledger + Bulk Transfer.** Flutterwave
    **cannot auto-split subscription/recurring charges** (verified: help center "You can't
    split payments for subscription payments or donations"; the Payment-Plan API path
    carries no `subaccounts` split field). So each billing cycle:
    Flenq collects the full monthly amount via a Payment Plan into its merchant account →
    credits the developer's ledger in D1 (the 70% share) → pays developers their 70%
    monthly via **Flutterwave Bulk Transfer**.
  - Single/one-time installs (if offered later) CAN auto-split at charge time via the
    `subaccounts` field — no ledger needed for those.

### Developer-trust consideration (adoption risk)
Managed monthly payout requires developers to trust Flenq to remit 70% each month. This
is an inherent tension with curated marketplaces. Mitigations to bake in at launch:
clear payout schedules, public payouts-on-time track record, transparent ledger per
developer (see §5.7 ledger table), and the verified-developer vetting signaling trust.
This is a real consideration the marketplace launch (Phase 2/Year 1) must address.

### Subaccount split (reference — single one-time charges)
- **Flenq = the main (merchant) account.** Each verified developer is added as a
  **subaccount** (their bank account, or a Flutterwave account via `is_f4b_account=true`
  using their MID). Sellers are vetted by Flenq before publishing.
- Passing `subaccounts` with `transaction_charge_type: "percentage"` and
  `transaction_charge: 0.30` → Flenq takes 30%, the dev's subaccount auto-settles 70%.
  Works on Inline / Standard (Flutterwave-hosted) / HTML / direct card charge.
- **Not used for recurring** — shown only as the single-charge reference; the marketplace
  flagships recurring, which the ledger flow below handles.

### Ledger + payout flow (the recurring model — PRIMARY)
1. Create a Payment Plan per dev/agent (or one plan with dynamic amounts) on Flenq's
   merchant account; business subscribes (card tokenized).
2. Flutterwave sends `charge.completed` webhook on each billing cycle.
3. Flenq appends to the developer's ledger in **D1** (70% of each payment, net of
   Flutterwave fees) — the **single source of truth** for what each dev is owed.
4. Monthly, run a **bulk transfer** (Flutterwave `/v3/bulk-transfers`) to pay out each
   dev their 70% ledger balance; mark ledger rows paid on `transfer` webhook success.
   Reference/idempotency keys prevent double payouts.
- Settlement caveat: split requires **automatic** (not manual) settlement; NGN 10k+ pays
  attract a NGN 50 CBN stamp duty; fee tiers apply (NGN 10/25/50 payout in Nigeria).

### Risk & fees
- **Chargebacks/disputes are logged against Flenq's account** (the aggregator) → Flenq is
  responsible for vetting devs. Matches the verified-developer curation model.
- Fees: Flutterwave per-transaction % (local ~1.4% + platform; cross-border ~4.8%) +
  payout/transfer fees. Flenq absorbs or passes a % to buyers; price decided at build
  **plus** any FX if dev/buyer countries differ.

## 12. Open Items (verify at build time)
- **~~AI Worker + BYOK security~~ → RESOLVED** (see §5.6): Workers AI default +
  AI Gateway BYOK ("Store Keys") + Secrets Store per-user key isolation. Remaining build
  detail: decide Secrets Store vs gateway-native BYOK for per-user keys (two equivalent
  paths) + per-tenant rate-limit budgets.
- **~~Flutterwave recurring split~~ → RESOLVED** (see §11): recurring marketplace 70/30
  uses Flenq-ledger (D1) + monthly Flutterwave Bulk Transfer (subscriptions can't be
  split). Single charges can split via `subaccounts`. Remaining build detail: bulk
  transfer scheduling + idempotency, FX for cross-border dev payouts.
- **Gmail OAuth (user experience = "Connect Gmail" / Log in with Google):** users just
  authorize via Google's consent screen — no Google Cloud setup, no scopes, no
  verification on the user's side (platform-owned intermediary model, like Zapier /
  n8n Cloud). Flenq-internal requirements:
  - Flenq owns the Google Cloud app (client ID) and gets it **published + verified**
    before launch (Testing status = 7-day token expiry + 100-user cap, so must be In
    production).
  - **Scope discipline is the cost lever:** use `gmail.modify` (read + send, cannot
    permanently delete), which keeps verification on the **free, no-CASA** sensitive
    scope track (~2–4 weeks). Avoid `gmail.readonly` / `mail.google.com` + storing mail
    bodies server-side, which triggers the paid CASA Tier 2 audit (2026 self-serve
    ~$540–1000) + annual re-verification. Decide exact scope + whether mail touches
    storage at connector build.
- Launch checklist: register Flenq as Flutterwave seller, set up Payment Plans, create
  developer subaccounts (for single-charge splits) / payout beneficiaries (for bulk
  transfers), set up OAuth verification.

### Resolved in this pass
- **Inbound queue location** → resolved (spec §5.3): Cloudflare Queues decoupled between
  the connector Worker and the engine; consumer resumes the Workflow. Open sub-decision
  at build: per-channel vs shared queue; dedupe on message id for at-least-once.
- **Marketplace 70/30 payout method** → resolved (spec §11): recurring → Flenq-ledger
  (D1) + monthly Flutterwave Bulk Transfer; single charges → `subaccounts` split.
  Flenq's own platform subscription → Payment Plan, no split.
