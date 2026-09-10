# Flenq — Connectors & Integrations Program (v1)

> Consolidated spec for the connector program (design session 2026-09-09):
> channel connectors as per-Worker ingress/egress, per-channel queue topology,
> the shared ingress/egress contracts, the credential model, file manipulation +
> the deterministic converter worker, and the skills/MCP integration layer.
> Ends with the **reference build plan: Telegram** (~§11). Each channel then has
> its own spec — `docs/connector-<channel>-v1.md` (Telegram is fully authored;
> others are skeletons pending official research).
>
> Developer-facing implementation detail lives in `docs/architecture.md`
> (§1.1, §7.5); the phase plan in `docs/spec.md` (§3.5, §5 Phase C), the
> adapter gaps in `docs/adapters-checklist.md` (§2).

---

## 1. Scope

Everything decided in this session, down to the Telegram reference connector:

- **Connector program** — taxonomy, one Worker per channel, shared library.
- **Queue topology** — per-channel `X_IN`/`X_OUT` pairs, flow-level fan-out.
- **Ingress contract** — webhook → verify → parse → queue → engine resume.
- **Egress contract** — `chat_output` → `ChatAdapter` → connector `/send` → queue → provider.
- **Credential model** — BYO per channel; the `connections`/`secrets` backend; Gmail central OAuth; WhatsApp Meta.
- **File manipulation + converter worker** — deterministic WASM conversions, `convert` block + agent tool.
- **Skills & MCP** — skill manifest vs tools; `mcp_call` block + agent-native tools.
- **Roadmap + the Telegram reference build** (this spec §11 → `docs/connector-telegram-v1.md`).

Prior locked decisions that this program builds on (not re-litigated here):
`architecture.md` §1.1 (one Worker per connector), §7.5 (taxonomy — blocks are executors,
not per-Worker), §7.10 (connection/secrets resolver bridge over the `API` service binding);
`spec.md` §3.5, §3.9 (skills = native callables or MCP); `packages/shared` message model.

---

## 2. Taxonomy (recap, locked)

- **Channel connectors** (per-Worker **ingress + egress**): `whatsapp · gmail · email ·
  web-chat · telegram · sms`. Each is its own deployed Worker, channel-isolated: BYO
  credentials per channel, independent deploy/scale/region, marketplace potential later.
- **Action / integration blocks** (tool blocks, **NO Worker**): Google Sheets/Notion/
  Calendar/social posting — run inside the engine (`http`/SDK) with a Connection secret;
  agent-callable as tools.
- A service may be **both** (Gmail: channel + action). **Blocks are executors, not
  per-Worker** — one flow = one engine runtime. §7 `architecture.md`.

| Channel | Worker | Creds | Status |
|---|---|---|---|
| web-chat | engine-native (`ChatSession` DO + WS) | none | ✅ built (engine-side; frontend WS client pending) |
| telegram | `apps/connectors/telegram` | BotFather token + webhook secret | 🟡 spec done → building (reference) |
| whatsapp | `apps/connectors/whatsapp` | Meta system-user token + phoneNumberId + businessAccountId + verify token | ⬜ spec skeleton |
| gmail | `apps/connectors/gmail` | central Google OAuth (or BYO client id/secret) | ⬜ spec skeleton |
| email | `apps/connectors/email` | BYO SMTP/IMAP | ⬜ spec skeleton |
| sms | `apps/connectors/sms` | BYO provider (e.g. Twilio) | ⬜ spec skeleton |

---

## 3. Queue topology (locked)

**Each channel owns a private inbound + outbound queue pair; nothing is shared
across channels** — channel isolation, independent concurrency/retry/DLQ tuning, and
per-channel rate limiting live entirely inside the channel's own worker + queues.

```
                        INBOUND  (provider → flow)
  Provider webhook ──▶ apps/connectors/<ch> ──verify──▶ <CH>_IN queue ──consumer──▶ engine CHAT_QUEUE
                              │   (ack 200 fast)                                          │
                              └── parse → normalize InboundEvent ──────────────────────────┘
                                                                                          ▼
                                                              handlers.queueMessages (dedupe by
                                                              event_id+instance_id, KV) ──▶ sendEvent() ──▶ AGENT_WORKFLOW


                        OUTBOUND  (flow → provider)
  chat_output (channel) ──▶ ChatAdapter ──service binding /send──▶ <CH>_OUT queue ──consumer──▶ provider API
                                                                    (retry + retry_after sleep + DLQ)
```

- **Fan-out is flow-level, not queue-level**: one `chat_input` from channel A can feed N
  `chat_output` blocks targeting channels B/C/D. Each outbound hop lands on its own
  channel's `_OUT` queue, so throttling/failures in one channel never block another.
- Engine-side publish into `CHAT_QUEUE`: the existing `queueMessages` consumer already
  **dedupes (KV by `event_id`+`instance_id`)** and resumes the flow via `sendEvent()`
  (see `apps/engine/src/handlers.ts`). Connectors publish already-normalized
  `InboundEvent`s; **no engine change is required for inbound**.

---

## 4. Ingress contract (all channels)

Shared shape, implemented per channel in `packages/connectors`:

1. **Webhook route** — `POST /webhooks/:connectionId` (path-keyed per user connection;
   channel name conveyed by the channel's own Worker, so no cross-channel routing).
   Custom domain recommended (Telegram **requires** one — `*.workers.dev` certs are not
   accepted; use a stable custom host like `telegram.flenq.com`).
2. **Secret verification** — provider-specific header, compared constant-time
   (Telegram: `X-Telegram-Bot-Api-Secret-Token`; WhatsApp: `X-Hub-Signature-256`;
   Gmail: push notification ack/claim). Reject non-matching or malformed fast (401/400).
3. **Ack the provider fast (200)** — push work to the channel's `_IN` queue and return;
   never do provider API work in the webhook handler. Telegram retries non-2xx.
4. **Parse + normalize to `InboundEvent`** (from `packages/shared/src/message/message.ts`):
   - `event_id` — channel-scoped, idempotent: `tg:<update_id>`, `wa:<message_id>`,
     `gmail:<history_id>:<message_id>`, `email:<message_id>`, `sms:<sid>`.
   - `instance_id` — resolved from connection (see §6); target Workflow instance.
   - `type: "message"`, `channel: "<channel>"`.
   - `message` — `Message` with `session_id` (stable channel-scoped chat id), `text` or
     content blocks, `media` (normalized `MediaAttachment[]`, downloaaded to R2
     best-effort).
5. **Consumer** — per-channel concurrency; resolves the connection secret, resolves
   `instance_id`, downloads media, publishes the normalized `InboundEvent` to the
   engine's `CHAT_QUEUE`. Engine dedupe/resume is already wired (§3).

---

## 5. Egress contract (all channels)

- `chat_output` (channel `<ch>`) → `ChatAdapter.send` (`packages/engine/src/executors/chat.ts`)
  dispatch by `channel` — implemented in `apps/engine/src/adapters/chat.ts`.
- For channel workers, the adapter calls the connector's internal `POST /send` over a
  **service binding** (e.g. `TELEGRAM_CONNECTOR`), gated like the API's internal routes
  (service-binding-only; request-time secrets never exposed).
- Request shape (zod-validated):
  ```
  POST /send { chat: { connectionId, sessionId }, message: { text, media?: MediaAttachment[], parseMode? } }
  ```
- The connector resolves the channel secret, **enqueues to `<CH>_OUT`**, returns `{ ok,
  queued }`. The `_OUT` consumer is the single place that talks to the provider:
  - rate limiting per chat + per account (Telegram: ~1 msg/s per chat, ~30/s global —
    see `connector-telegram-v1.md` §6);
  - `429`/`retry_after` → sleep then retry (visibility-based, never a busy retry loop);
  - permanent rejections (unknown chat / invalid token) → DLQ + logged, not retried.
- Media egress: connector fetches the engine R2 `/media/{key}` body and uploads it to the
  provider (multipart) rather than handing the provider a private URL.

---

## 6. Credential model (locked)

Reuses the Phase-A `connections` + `secrets` backend (`apps/api/src/db/schema.ts`):
`connections` = non-secret descriptor (`type`, `config`); `secrets` = encrypted-at-rest
value, `connectionId`-nullable, owner-scoped. The engine resolves secrets via the internal
`GET /internal/connections/:id` endpoint over the `API` service binding
(`apiSecretsResolver`, `architecture.md` §7.10).

Per channel (decisions recorded — "BYO, we register nothing" unless noted):

| Channel | `connection` config (non-secret) | secret(s) | Registration |
|---|---|---|---|
| telegram | `botUsername`, `webhookSecret`, `defaultInstanceId` | `botToken` | none (BotFather) |
| whatsapp | `phoneNumberId`, `businessAccountId`, `defaultInstanceId` | `systemUserToken`, `webhookVerifyToken` | none — user owns the Meta Business Manager |
| gmail | `kind: "central" \| "byo"`, scopes | central: `refreshToken`; byo: `clientId`, `clientSecret`, `refreshToken` | **we** register the central Google OAuth app (`gmail.send` + `gmail.readonly`/`modify`, redirect URL); BYO fallback |
| email | `host`, `port`, encryption | `user`, `password` (SMTP) / IMAP creds | none |
| sms | `provider` | provider API key | none (user's Twilio) |

- "AI action on a channel" (e.g. Gmail compose) = an **engine AI block** + the channel
  adapter, **not a separate OAuth/credential** — no extra auth surface.
- WAIT/GUARD: **never put tokens in `agents.flow_graph`** plaintext (vault work is tracked
  separately in `spec.md` §3.7); connection row holds only non-secret config + a
  `connectionId` reference the flow binds to.

**Connection → instance resolution.** A channel connection must map to the `instance_id`
whose `chat_input` it feeds. Decided: non-secret mapping D1-side
(`connection` ↔ flow/instance), exposed via the API so a connector can resolve it on
inbound. When a connection has `defaultInstanceId`, that wins; otherwise the API resolves
the flow bound to the connection. Webhook path stays `:connectionId` — never the user's
instance id.

---

## 7. File manipulation + the converter worker (decided direction)

File handling is part of the connector program (channels move files). Decisions:

- **Inbound files**: connector downloads provider file ids (Telegram `getFile` ≤
  20 MB; expires ≥1h) → stores into the shared R2 bucket (`flenq-engine-media-dev`) →
  `Message.media[]` with `/media/{key}` URLs. Media is normalized once, everywhere
  (`packages/shared/src/message/media.ts`).
- **Document manipulation** is a first-class engine surface **before** AI: a
  **`convert` block** (deterministic step, no AI required). Input sources are bindable —
  R2 key, `{{ step.<webhook>.body.file_url }}`, or data URL — so a webhook that receives a
  file URL feeds `convert` directly.
- **Converter Worker** (`apps/converter`, a separate deploy): `POST /convert
  { source: {key|dataUrl}, to, key?, options? }` → reads from R2 → converts → writes result
  back to R2 → returns `{ url }`.
  - **WASM-bundled pure libs** (no native deps, Workers-safe):
    `@jsquash/*` (png/jpeg/webp/avif), `pdf-lib` (merge/split/fill), `mammoth`
    (docx→html), `xlsx`/SheetJS (spreadsheets), `marked` (md→html), `fflate`
    (zip/gzip/tar).
  - **`ffmpeg.wasm` deferred** — SharedArrayBuffer + pthreads are not usable on Workers;
    re-evaluate if container-backed compute lands.
  - **Overflow path**: size caps + Cloudflare Queues/Workflows for heavy jobs (v1 is
    synchronous + capped; queue-resume later).
  - Scaling is implicitly fine: Cloudflare runs many isolates per Worker; each Worker
    step gets its own isolate (per-isolate concurrency is in the thousands, 128 MB
    memory), so a single deploy scales. **Lazy-load WASM per format** and bundle
    per-conversion variants to keep the deploy lean.
- **`convert` as agent tool**: add `convert` to the agent's tool allowlist
  (`AGENT_TOOL_BLOCK_KEYS`) with a real parameter schema so the agent can convert files
  mid-conversation (e.g. "turn this docx into a PDF").

---

## 8. Skills & MCP (decided direction)

**Skills ≠ tools.** A skill is an *instruction + optional toolset*; a tool is an *atomic
operation*. Skills are a **layer above tools**.

- **Skill manifest** (declarative, no code):
  ```
  { name, description, instruction, tools?: [block | saved-function | remote-op], auth? }
  ```
  - `tools` optional — an instruction-only skill (e.g. a "frontend QA" skill) needs no API.
  - `remote-op` = a named, described operation on a product API pack ("Figma skills like
    figma.createText", Gmail actions, etc.) — **product API packs entirely distinct from
    the canvas-curated functions**, not a second architecture.
- **How skills are attached**: a `skills` field on the `agent` block; each skill referenced
  by id or URL. Loading a remote skill = fetching a **declarative manifest** (zod-validated
  `{name, description, instruction, ...}`) — never remote code — plus a user approval step,
  so remote loading stays safe (no RCE surface).
- **MCP** is separate from skills and provided as both:
  - an `mcp_call` block (canvas-callable), and
  - agent-native tools `mcp.<server>.<tool>` referenced from the agent `tools` allowlist.
  - Server registrations (URL + token) live in the connections/secrets backend; runtime
    calls go through a pinned stateless MCP client (Cloudflare has a remote MCP client
    story for Workers). (`spec.md` §3.9 already frames external plugins this way.)
- Ordering: **connectors first → converter worker → then skills/MCP** (§10).

---

## 9. Security posture (all connectors)

- Secrets only via the connections/secrets backend; connector workers hold tokens in
  runtime memory (KV-backed config cache, never D1/flow config/URLs).
- Webhook routes: constant-time secret compare; strict JSON body size caps; no SQL, no
  eval in connectors (zod-parse everything).
- Service-binding egress gated exactly like the API internal routes
  (`CF-Connecting-IP` absence check).
- Webhook URLs are per-connection (`/webhooks/:connectionId`) so a revoked connection
  immediately stops receiving updates (provider webhook deleted / filtered at the route).
- Custom-domain TLS: where the provider requires one (Telegram), the domain is the
  connector host; certificate is the platform's, so nothing per-user.

---

## 10. Roadmap

| Step | Scope | Spec |
|---|---|---|
| 1 | **Telegram reference connector** (this program's build pattern) | `connector-telegram-v1.md` ✅ full |
| 2 | WhatsApp (Meta Cloud API) | `connector-whatsapp-v1.md` skeleton |
| 3 | Email (SMTP/IMAP) | `connector-email-v1.md` skeleton |
| 4 | Gmail (central OAuth) + AI actions | `connector-gmail-v1.md` skeleton |
| 5 | SMS | `connector-sms-v1.md` skeleton |
| 6 | web-chat frontend WS client (finish web-chat) | `connector-web-chat-v1.md` skeleton |
| 7 | Converter worker + `convert` block/agent tool (§7) | — |
| 8 | Skills & MCP (§8) | — |

Each channel's spec is authored (full detail) **before that channel is built**, starting
with Telegram. Build order per channel: `packages/connectors` → channel worker →
engine `ChatAdapter` wiring → Connect UI → tests + docs.

---

## 11. Reference build plan — Telegram (down to the wire)

**Pattern**: shared lib (client/verify/mapping/schemas + tests) → channel Worker
(webhook + queues + `/send`) → engine adapter wiring → Connect UI → tests/docs.

The full channel spec with official Telegram API facts lives in
`docs/connector-telegram-v1.md`. The build plan, phase by phase:

| # | Phase | Deliverable |
|---|---|---|
| P0 | Research | **done** — webhooks guide + Bot API (webhook requirements, setWebhook, Update/Message shapes, rate limits, file download) |
| P1 | `packages/connectors` | `@flenq/connectors` package: Telegram client, webhook verifier, update→`InboundEvent` mapper, zod schemas, rate-limit helper; unit tests; package tests + typecheck green |
| P2 | `apps/connectors/telegram` | Worker: `/webhooks/:connectionId` route, `TG_IN` queue + consumer → engine `CHAT_QUEUE`, `TG_OUT` queue + consumer → Bot API, internal `/send`, `/health`, setWebhook helper; custom host assumed |
| P3 | engine | `chatAdapter` `telegram` channel → `TELEGRAM_CONNECTOR` service binding → `/send`; `telegram` in `CHANNELS` option (model-options); no-op fallback removed for telegram |
| P4 | Connect UI | Connect-Telegram drawer: BotFather token + webhook secret → `getMe` Test → `setWebhook(url, secret_token)` → writes connection + secret; connection→`instance_id` mapping |
| P5 | tests + docs | connector tests, engine adapter test, `adapters-checklist.md` §2 flip, `architecture.md` §1.1 checklist tick |

**Key Telegram constraints to respect during the build** (official, verified):
custom HTTPS domain required (`*.workers.dev` rejected) · subnets
`149.154.160.0/20` + `91.108.4.0/22`, ports `443/80/88/8443`, TLS 1.2+, cert CN/SAN
match · no query params in the webhook URL · ack 200 fast (Telegram retries non‑2xx) ·
`secret_token` 1–256 chars `[A-Za-z0-9_-]` sent as `X-Telegram-Bot-Api-Secret-Token` ·
`update_id` monotonic (dedupe) · `429` → `ResponseParameters.retry_after` seconds ·
`getFile` links valid ≥1 h, max 20 MB.