# Flenq — Telegram connector (v1)

> **Reference channel connector.** Implements the per-Worker channel pattern from
> `docs/connectors-v1.md`. This spec is **fully authored** from official Telegram
> docs (webhooks guide + Bot API, fetched 2026-09-09) before any code is written.
> Build plan P0–P5 lives in `docs/connectors-v1.md` §11; this file is the source of
> truth for the Telegram-specific design.

---

## 1. Goal

Let a flow receive Telegram messages (private chats + group mentions) and reply with
text/media: `chat_input`/`chat_output` with `channel: "telegram"`. One flow = one bot
user, delivering fan-out to other channels via the normal flow-level `chat_output`.

---

## 2. Provider facts (official — verified from the Bot API 10.3 docs)

### 2.1 Auth
- Bot token from **BotFather**, shape `123456:ABC-DEF…_–` — used in every request:
  `https://api.telegram.org/bot<token>/METHOD_NAME`. UTF-8 everywhere; methods are
  case-insensitive; params via JSON body (except file uploads → multipart).
- Response envelope: `{ ok: true, result: … }` or `{ ok: false, error_code?,
  description, parameters? }`.
- `getMe` validates the token, returns the bot `User`.

### 2.2 Webhook (the only transport we use — never getUpdates long-polling)
- **Custom HTTPS domain required.** Telegram rejects `*.workers.dev` certificates, so
  the connector must live on a stable custom host (e.g. `telegram.flenq.com`).
- Delivery from subnets **`149.154.160.0/20` and `91.108.4.0/22`**, ports **443 / 80 /
  88 / 8443**, **TLS 1.2+**, cert **CN/SAN must match the domain**.
- Webhook URL carries **no query params** → the per-bot path is a path segment:
  `https://telegram.flenq.com/webhooks/<connectionId>`.
- **`setWebhook(url, { secret_token, allowed_updates?, max_connections?, drop_pending_updates? })`**
  — returns `true`; `secret_token` 1–256 chars, charset `[A-Za-z0-9_-]`. Every webhook
  request then includes header **`X-Telegram-Bot-Api-Secret-Token`** with that value
  (our verification). Webhook disabled ⇏ `getUpdates`; using both is an error.
- **Retry policy:** a delivery is retried on any non-2xx response and abandoned "after a
  reasonable amount of attempts" — so the webhook handler must **ack 200 fast** and push
  work to a queue.
- `getWebhookInfo` → `WebhookInfo { url, pending_update_count, last_error_date,
  last_error_message, allowed_updates, … }` (status in the Connect UI).
- `max_connections` default 40 — lower on the connector to keep burst bounded.

### 2.3 Updates
- Each delivery is a JSON `Update`; **at most one** optional kind is present per update
  (message / edited_message / channel_post / callback_query / my_chat_member / …).
- `update_id`: positive, increases sequentially — the **idempotency key**
  (`event_id = tg:<update_id>`). After a week of no updates, ids restart randomly — keep
  KV dedupe but bound the set by these resets (finalized: dedupe with the SAME
  resilience as the engine's `event_id`+`instance_id` KV check).
- `allowed_updates: ["message", "edited_message"]` at first — text/photo/voice/document
  private + group inbound. `message_reaction*` need admin + explicit opt-in (later).

### 2.4 Message/Minor structure
- `Message`: `message_id`, `date`, `chat { id, type, title?, username?, first_name? }`,
  optional `from { id, is_bot, first_name, username, language_code }`, and **one** content
  kind: `text`, `photo: PhotoSize[]`, `voice { file_id, mime_type?, duration,
  file_size? }`, `document { file_id, file_name?, mime_type?, file_size? }`, etc.
  `caption` is the text on media; user IDs/chats ≤ 52 significant bits → **string, never
  JS `number`** (chat.id serialized as string in `session_id`).
- Ignore messages sent **by a bot** (`from.is_bot === true`) — including ourselves.

### 2.5 Files & rate limits
- `getFile(file_id)` → `File { file_id, file_unique_id, file_path? }`; download via
  `https://api.telegram.org/file/bot<token>/<file_path>`. **Link valid ≥ 1 h** after
  `getFile`; re-request if expired. Max file 20 MB.
- **Rate limits** (bot guidance): ~1 msg/sec **per chat**, ~20/min per group, ~30/sec
  total across broadcasts. **429** errors carry `parameters.retry_after` = seconds to
  wait. Official posture: **use a queue and sleep exactly `retry_after`** on the retry.
- `sendMessage` requires `chat_id` + `text` (1–4096 chars); `parse_mode ∈ {HTML,
  MarkdownV2, Markdown}` (v1: send plain text — the engine already formats replies; a
  `parseMode` pass-through exists in the `/send` contract for the future).
- Media send: `sendPhoto`/`sendVoice`/`sendDocument` with a `file_id`, `URL`, or
  uploaded file (multipart). `caption` alongside. v1 uploads from the R2 body.

---

## 3. Deploy shape

- **Worker**: `apps/connectors/telegram`, deploy name `flenq-connector-telegram`,
  bound to the custom host (route/custom domain `telegram.flenq.com`). Modeled on
  `apps/code-runner` (plain Worker + `wrangler.jsonc`; `observability` on;
  `nodejs_compat` only if a dep needs it — prefer none).
- **Package**: `packages/connectors` (workspace `@flenq/connectors`) holds the
  Telegram client + verifier + mapper + schemas + rate-limit helper, all pure +
  unit-testable in Node (mirror `packages/engine` package/tsconfig/vitest setup).
- Custom domain flag: the **Connect UI must warn** that Telegram requires a custom host
  (the webhook install step fails on `*.workers.dev`).

### 3.1 Bindings / env
| Binding | Type | Purpose |
|---|---|---|
| `TG_IN` | Queue | inbound updates (per-bot dedupe/ordering; consumer → engine) |
| `TG_OUT` | Queue | outbound deliver (per-chat rate limiter; retrier) |
| `API` | Service (`flenq-api`) | resolve connection → secrets + `instance_id` (internal route, service-binding-gated) |
| `ROOT_STORAGE` | R2 | inbound media capture (`/media/<connectionId>/<file_unique_id>.<ext>`) |
| `MEDIA_PROXY`? | — | media egress fetches engine `/media/{key}` body for upload (subject to same-key resolution) |

Env on `Env`: queues, service, R2, plus `TG_API_BASE` (default `https://api.telegram.org`).

---

## 4. Connection & secrets

`connections` row (type **`telegram`**), non-secret config:
```jsonc
{
  "type": "telegram",
  "config": {
    "botUsername": "@myflowbot",   // from getMe (display only)
    "webhookSecret": "<random 32+ hex, stored? non-secret? see below>",
    "defaultInstanceId": null,     // optional 1:1 shortcut (connectors-v1 §6)
    "webhookPath": "<short uuid>, kept stable"
  }
}
```
`secrets` row (secret, `connectionId`): `{ "botToken": "<BotFather token>" }`.

**Security decision:** `webhookSecret` is the provider-facing secret token. Per the
backend model, secrets live in the `secrets` table (encrypted at rest) — so
`webhookSecret` sits in **secrets**, not the non-secret `connection.config` (keep the
`connection` row to non-secret metadata only). Tokenize `getMe` display fields on
`connection.config`.

`/internal/telegram/connections/:id` (API) returns `{ config, secrets: { botToken,
webhookSecret }, instanceId|null }` to the connector over the service binding — same
isolation as `apiSecretsResolver` (`architecture.md` §7.10).

---

## 5. Inbound (TL webhook → flow)

### 5.1 Route `POST /webhooks/:connectionId`
1. Resolve connection via API binding; **404** if unknown.
2. Constant-time compare `X-Telegram-Bot-Api-Secret-Token` vs `webhookSecret` →
   **401** on mismatch.
3. Json-parse body (≤ 512 KB cap); shape-check with the zod `TelegramUpdate`.
4. If the update is not a `message`/`edited_message` or `from.is_bot`, **ack 200, drop**.
5. Map → normalized envelope, **enqueue `TG_IN`**, then **ack 200 immediately**.

> All provider-API work belongs in the consumer, never in the webhook handler.

### 5.2 `TG_IN` consumer
Per-channel concurrency bounded (the webhook sets `max_connections` low); per-`update_id`
ordering is best-effort (update is idempotent by `tg:<update_id>`; engine dedupes).

1. Resolve connection + secrets + `instance_id` (API binding).
2. `event_id = "tg:<update_id>"`, `instance_id`, `type:"message"`,
   `channel:"telegram"`.
3. `session_id = "tg:<chat.id>"` (string). Private + group both map to their own
   `chat.id` — memory is per-chat, per-bot. (Topic/message_thread v1: flatten to the chat;
   document as a limitation.)
4. `text = update.message.text ?? update.message.caption ?? ""`.
5. **Media in** (best-effort, never fail the event on a download error):
   - `photo` → largest `PhotoSize.file_id` → `getFile` → download → R2
     key `telegram/<connectionId>/<file_unique_id>.jpg` →
     `MediaAttachment { kind:"image", url:"/media/<key>", key, contentType, name }`.
   - `voice` → similar, `kind:"voice"`, mime from `mime_type`/`kindFor`.
   - `document` → `kind: kindFor(file_name/mime)` (usually `"file"`), preserve name.
   - Album (`media_group_id`): v1 delivers **each** media message as its own event
     (dedupe key is `tg:<update_id>`, so they don't collide); grouping is a known
     limitation.
6. Publish `InboundEvent` to the engine **`CHAT_QUEUE`** (existing consumer dedupes +
   resumes the Workflow — `apps/engine/src/handlers.ts`; no engine change for inbound).

### 5.3 Zod contracts (`packages/connectors/src/telegram/`)
- `TelegramUpdate` — subset: `update_id`, `message?`, `edited_message?`;
  `Message`: `message_id`, `date`, `chat { id, type, title?, username?, first_name? }`,
  `from?`, `text?`, `caption?`, `photo?`, `voice?`, `document?`, `media_group_id?`;
  `PhotoSize`, `Voice`, `Document` minimal; unknown fields passthrough (`.passthrough()`)
  so future API fields don't break parsing.
- `TelegramSend` (internal `/send` body) — `{ chat: { connectionId, sessionId } },
  message: { text, media?, parseMode? } }`.
- `TelegramConnection` config + secrets schema.

### 5.4 Mapper (pure)
`telegramUpdateToInbound(update, { connectionId, instanceId, media }) → InboundEvent`,
unit-tested against the official example update payloads.

---

## 6. Outbound (`chat_output` → Telegram)

### 6.1 Engine side
`apps/engine/src/adapters/chat.ts` gains a `telegram` branch (service binding
`TELEGRAM_CONNECTOR` → `flenq-connector-telegram`):
```
POST /send  { chat: { connectionId, sessionId }, message: { text, media?, parseMode? } }
```
`connectionId` comes from the `chat_output` node config (binding picker) cascading down to
`chat_input`. Delivery via `fetch(binding)`, no per-user token inside the engine
(request-time secret handling in the connector only). Keep the safe no-op fallback for
`telegram` when the binding is absent (existing deferred-channel behavior) so old flows
never error.

### 6.2 Connector `/send`
1. Validate with zod; resolve connection + `botToken`.
2. Reject unknown connection / missing token → `400`.
3. **Enqueue `TG_OUT`** `{ connectionId, sessionId: chatId, message, attempt: 0 }`,
   return `{ ok:true, queued:true }`.

### 6.3 `TG_OUT` consumer (the only place that calls the Bot API)
1. **Per-chat token bucket** (in-memory KV-friendly counter per `chatId`): ~1 msg/s per
   chat, global burst ceiling ~30/s. Serialized per chat via queue concurrency + a short
   retry-backoff on `retry_after`.
2. Deliver:
   - text only → `sendMessage(chat_id, text, parseMode?)`;
   - with media → fetch R2 body → `sendPhoto` / `sendVoice` / `sendDocument` (multipart)
     with the caption text; a caption over 1024 chars → send text separately.
3. Errors:
   - **429 (+`retry_after`)** → requeue with visibility/backoff = `retry_after`
     (cap at queue max), never busy-loop.
   - **400/403 (chat not found / bot blocked / chat migrated)** → **DLQ + log** with a
     stable `ChatReadableError` (surface in run inspector / Connect UI), drop.
   - transient/`5xx` → retry with backoff (bounded attempts), then DLQ.
4. Return `message_id` from the API as the send result (fed back to
   `chat_output` output / `ChatAdapter.send` return).

---

## 7. Connect-Telegram UI (P4)

Drawer on the Connections screen:
1. **Bot token** (secret input) + optional **webhook secret** (default: generated) →
   **Test** calls the internal `POST /test` (`getMe`, returns `@username`, displays ok).
2. **Install webhook**: shows the target URL
   `https://telegram.flenq.com/webhooks/<connectionId>` + a clear **custom-domain
   required** note; calls internal `POST /install-webhook` → `setWebhook(url, {
   secret_token, allowed_updates: ["message","edited_message"], max_connections })`.
3. **Status**: `getWebhookInfo` surfaced (url, pending_update_count, last_error*).
4. Persists `connection` + `secrets` rows; optional `defaultInstanceId` picker (binding
   a connection to one flow) — otherwise the connection→instance mapping is the general
   mechanism (connectors-v1 §6).
5. **Revoke**: `deleteWebhook` + delete rows.

---

## 8. Testing (P1/P5)

- `packages/connectors` unit tests (Node, vitest): webhook verifier (constant-time,
  wrong/missing secret, length), mapper (text/photo/voice/document/caption/edited,
  bot-message skip, 52-bit chat id as string), zod rejects/accepts, rate-limit helper,
  envelope builder. ~30 tests.
- `apps/connectors/telegram` (miniflare): webhook route (404 unknown connection, 401
  bad secret, 200 + enqueue, oversized body), `/send` (400 unknown / ok + enqueue,
  missing token), consumer retry-on-429/`retry_after` + DLQ on 400.
- Engine: `telegram` branch adapter test with a fake service binding fetcher.
- Typecheck across the repo; docs checklists flipped (P5).

---

## 9. Flow-level bot attach & go-live (design — attach ≠ deploy)

> User requirement (2026-09-13): connecting a bot to a flow must be possible **from the
> flow itself**, and **attaching must NOT make the bot go live immediately**. Today the
> only path is Settings → Integrations, and `connectTelegramService` instantly creates a
> live instance + installs the webhook. This section splits "attach" from "deploy".

### 9.1 Problem summary
- Current attach = `connectTelegramService` (Settings-only): stamps outputs, **creates a
  live `resume_or_create` instance**, installs the webhook — the bot answers real Telegram
  traffic the moment a token is saved. There is no "draft/attached, not live" state.
- Users want: pick/attach a bot on the canvas, stay offline until an explicit **Deploy**.

### 9.2 Connection states (extend `toView`)
| State | Meaning | Instance | Webhook |
|---|---|---|---|
| `created` | token saved, `getMe` ok, no flow | none | not installed |
| `attached` | linked to `agentId`, outputs stamped | none (draft) | **not installed** |
| `live` | attached + deployed | `flow-<agentId>` (deploy mode) | installed |
| `paused` | live but stopped | deactivated | installed (or optionally uninstalled) |

Derived from existing fields: `attached` = `config.agentId` set but no `config.instanceId`
(or instance existed but never deployed); `live` = instance active. `webhookUrl`'s presence
is NOT the live signal — install happens at deploy.

### 9.3 In-canvas attach surface
- A **"Connect bot"→ drop-down** on the flow header (next to Deploy) plus an equivalent
  affordance inside the `telegram_input`/`telegram_output` inspector: lists existing
  Telegram connections (Settings-created or created inline via a token paste → `getMe`),
  plus "New bot…" (token input in a popover).
- Attach = **link only**:
  1. persist `config.agentId = <flowId>` on the connection row (mirrors
     `connectTelegramService`'s config update),
  2. stamp `connectionId`/`channel:"telegram"` onto this flow's `telegram_output`/
     `chat_output` nodes via the existing `stampTelegramOutputs`,
  3. save the stamped graph to the agent row (draft),
  4. return `{ status: "attached" }`. **No instance, no webhook.** The inspector shows
     "Attached to this flow — **Deploy to go live**".
- `Deploy` (existing editor button) is a **verb change**: when the flow has an attached
  (`attached`) telegram connection, deploy additionally does what
  `connectTelegramService` does today — `createInstanceService(mode:"resume_or_create")`
  with the stamped graph + `installWebhookBestEffort`. The connection flips to `live`.
- `Stop`/deactivate (existing `controlInstance deactivate`) pauses the live bot
  (`paused`); the attachment + webhook stay, so one **Deploy** resumes it.

### 9.4 API surface for attach
- `POST /telegram/:id/attach { agentId }` — link + stamp only (no instance/webhook).
  This is `connectTelegramService` minus `createInstanceService`/`installWebhook`.
- `connectTelegramService` (or `POST /telegram/:id/connect`) keeps the old behavior for
  callers that want instant-go-live; the UI no longer calls it implicitly.
- `resolveTelegramConnectionService` (connector `/internal/.../resolve`) unchanged: still
  lazily provisions the per-chat instance `flow-<agentId>-<tg:chatId>` on first inbound —
  which can only arrive after the webhook is installed, i.e. after deploy. No change.

### 9.5 Out of scope (kept for later)
- Broadcast/fan-out to all chats (see this doc's known limitations, §10) — unrelated to
  attach semantics.
- Multi-flow-per-bot and re-attach to a second flow (v1: one flow per bot connection,
  matching today's 1:1 instance model).

---

## 10. Known limitations (v1)

- Custom domain required (platform-hosted `telegram.flenq.com` — set the route at deploy).
- No `getUpdates` fallback; webhook-only.
- Group topic thread ids ignored (flattened to the chat); inbound albums delivered
  per-message (outbound albums ship with tier 2, §11.3).
- Media egress uploads from R2 body (no direct file_id reuse across bots — for our own
  inbound captions we can pass the original `file_id` as an optimization later).
- No paid-broadcast, business-connection, or reaction updates.

---

## 11. Full Bot API capability — progressive build (2026-09-16)

> **Strategy.** Flenq is a visual automation-workflow builder: flows trigger on events and
> run actions. Telegram is one channel (`chat_input`/`chat_output` + pinned
> `telegram_input`/`telegram_output` aliases). This connector is the **reference channel
> connector**: we go deep here (full Bot API parity, tiers below), and the *contract*
> that ships here — envelope, mapper, blocks, engine fields — is what the other in-flow
> channel connectors (WhatsApp, Gmail, Email, …) inherit. Core-on-every-channel,
> deep-on-Telegram. Audit vs Bot API 10.3 (2026-09-16): Flenq covered ~6% of the API
> then (12/190 methods; only `message`/`edited_message` updates). Build tier-by-tier;
> each tier is self-contained and shippable. **Tier 1 ✅ (2026-09) · Tier 2 ✅
> (2026-10-03) · Tier 3 ⬜** — see §11.2/§11.3/§11.7.

### 11.1 Design rules (the contract never breaks)

1. **Additive-only `POST /send`** — `message: { text, media?, parseMode? }` only ever grows
   new optional fields (`kind`, `action`, `keyboard`, `edit_target`, `reply_to`, …). Flows
   that predate a field work unchanged.
2. **Additive-only inbound mapper / `TG_IN`** — new update kinds (`callback_query`, `poll`,
   `message_reaction`, …) map to **new InboundEvent kinds** on the shared schema; existing
   `message`/`edited_message` handling is untouched.
3. **`allowed_updates` grows per install** — the webhook subscription becomes the **union**
   of update kinds the flow's blocks require (still capped: no blind `*`). Old installs
   keep `["message", "edited_message"]` until reinstall.
4. **A Tier ships whole** — connector schemas + outbound handler + inbound mapper/shared
   schema + block catalog + engine adapter fields + tests. No half-layers.
5. **Block surface = config-first, split later** — tier 1–2 features are **config on the
   existing `Telegram Out` / `chat_output`** node (keyboard, sticker, poll …) to keep the
   canvas clean. Split into dedicated blocks only when a capability needs rich per-node
   settings (tier 3: payments, stories, inline mode).

### 11.2 Tier 1 — conversational core (every bot)

Inbound `TG_IN` + `TelegramClient` + `TelegramSendRequest` + `chat_output` config:

| Feature | Bot API | Deliverable |
|---|---|---|
| Reply/input keyboards | `ReplyKeyboardMarkup`, `ForceReply`, `ReplyKeyboardRemove` | `message.keyboard` on `/send`; rows of labelled buttons; `parseMode` passthrough wired from the engine |
| Inline keyboards | `InlineKeyboardMarkup`, `InlineKeyboardButton` (url, callback_data, web_app) | `message.keyboard` (inline vs reply discriminated by shape); button rows rendered in block config |
| Button taps | `callback_query` update + `answerCallbackQuery` | new `InboundEvent` kind `callback_query` (`{ data, messageRef, userId }`); the flow `Wait`/`Listen` gates on it; auto-`answerCallbackQuery` ack (v1: empty ok) |
| Native media sends | `sendAudio`, `sendVideo`, `sendAnimation`, `sendVideoNote`, `sendSticker` | `message.media[].kind` already carries `audio`/`video`/`file` — **switch those to native methods** (`sendVideo` for video, etc.) instead of `sendDocument` default; add `animation`, `videoNote`, `sticker` kinds |
| Typing indicator | `sendChatAction` | `message.action: "typing"` (auto before long engine turns; START_PARTIAL support later) |
| Edit messages | `editMessageText/Caption/Media/ReplyMarkup`, `deleteMessage` | `message.edit: { messageId, replaceMedia? }` + `message.delete` on `/send`; enables "Confirming… → Confirmed ✓" UX |

### 11.3 Tier 2 — lead/booking depth (builds tier 1)

**Status: ✅ built (2026-10-03)** — schemas, client methods, outbound dispatch, inbound
mapper, shared event schema, catalog config, engine passthrough, tests (connectors 108 /
telegram worker 75 / engine pkg 243 / engine app 318). Implementation deltas vs the table:

- **Dispatch by payload presence**, not `message.kind`: `/send` accepts optional
  `poll`/`contact`/`location`/`venue` objects (zod-validated); the block's `kind`
  property only selects which `*Config` JSON field the executor passes (wrong-kind
  config never leaks into the send). Additive-only contract (§11.1 rule 1) holds.
- **Albums ship outbound-only**: `mediaGroup: true` delivers `media[]` as one
  `sendMediaGroup` (2–10 items, caption on the first, one rate-limit call); inbound
  album aggregation stays per-message (§10).
- **`poll_answer`** publishes a new `InboundEvent` kind `poll_answer`
  (`event_id: tg:pa:<update_id>`, `payload: { pollId, optionIds, userId, voterChatId }`),
  session = `voter_chat.id ?? user.id`. Non-anonymous group votes resolve to the voter's
  private session (known gap). Bare `poll` updates are relevance-skipped (state-refresh
  noise); `allowed_updates` grew to include `poll` + `poll_answer`.
- Rich inbound: `contact`/`location`/`venue` messages stay relevant with no text/media
  and map to camelCase `payload.{contact,location,venue}`; `audio`/`video`/`video_note`/
  `animation`/`sticker` are pending-media kinds.
- Message-level ops ride the same envelope: `pin`, `forwardTo`, `replyTo`, `mediaGroup`
  (config-first, no block splits — §11.1 rule 5). `forwardTo`/`copyMessage` use raw chat
  ids or `@username`.

| Feature | Bot API | Deliverable |
|---|---|---|
| Polls | `sendPoll`, `stopPoll`, `poll`/`poll_answer` updates | `message.kind: "poll"` with `{ question, options, is_quiz?, open_period? }`; `poll_answer` as InboundEvent for flows that score or branch on answers |
| Rich inbound content | `audio`, `video`, `video_note`, `animation`, `sticker` fields | extend `TelegramMessage` + mapper + media store (sticker/webp → image; video/audio → native kinds) |
| Media groups (albums) | `sendMediaGroup` | `message.media[]` with `media_group` flag → one event, one Telegram album (supersedes §10 per-message limitation) |
| Contact / Location / Venue | `sendContact`, `sendLocation`, `sendVenue` | `message.kind` variants with structured payloads; inbound `contact`/`location` also mapped |
| Forward / copy to human | `forwardMessage`, `copyMessage`, `sendMessage(reply_parameters)` | `message.forward_to: { chatId }` + `message.reply_to`; used by **handoff** (see §11.6) and agent tools |
| Pin / unpin | `pinChatMessage`, `unpinChatMessage` | `message.pin: true` (e.g. booking confirmation) |
| Channel post (outbound) | `sendMessage(chat_id="@channel" or -100…)` | **notify / post-to-channel** target; extend `telegramChatIdOf` to accept `@username`; inbound `channel_post` stays out of scope (v1) |

### 11.4 Tier 3 — platform surface (opt-in, block-split)

Kept as roadmap, not yet scoped in detail: `sendGift`, `sendInvoice` + `answerPreCheckoutQuery`,
`sendGame`, inline mode (`answerInlineQuery`), forum topics, business connections, stories,
rich messages / ephemeral messages (Bot API 10.1–10.3), `message_reaction` optics.
Each needs its own mini-spec before code (payments → KYC/counterparty notes; inline mode →
different trigger semantics).

### 11.5 Proactive sends & notify-one-user

Separate from reactive replies, enabled by the same `/send` pipeline:

- **Notify one user / channel** — any flow (cron-triggered, webhook-triggered, or agent
  tool) sends to `sessionId: "tg:<chatId>"` (or `"tg:@channel"`, tier-2) for a **verified**
  chat id. No subscriber registry needed. First class: an engine **agent tool
  `notify_telegram`** `{ connectionId, chatId, text }` + allow `chat_output` targets
  passed in state.
- **Broadcast / fan-out to many** — deferred (see §10): needs a subscriber registry + new
  anti-abuse/rate-limit design; §9.5/§10 keep it out of scope. NOT part of this roadmap's
  tiers 1–3.

### 11.6 Human handoff (agent tool — engine half exists)

Engine infrastructure already ships: `ChatSession` DO `handoff()` → `handoff_decision`
mailbox + broadcast `{type:"handoff", status:"decided"}`, pause/resume lifecycle.

- Expose as an **agent tool** `handoff_to_human` `{ reason, priority? }`: the AI decides
  when to escalate; the tool pauses the session, notifies the owning team, and resumes on
  handoff-done — all existing DO mechanics.
- **Delivery of the notification** uses this connector: `forwardMessage`/`copyMessage` to
  a team chat + `notify_telegram` to the on-call human (tier 2 surfaces, §11.3).
- A **block** (visual handoff-rules designer: SLA, auto-assign, notification channel) is a
  later flow-builder concern, not core to this connector.

### 11.7 Deliverable shape per tier

| Tier | Files touched | Tests |
|---|---|---|
| 1 ✅ (2026-09) | `packages/connectors/src/telegram/{schemas,client}.ts`, `apps/connectors/telegram/src/{outbound,inbound,handlers,schemas}.ts`, engine `adapters/chat.ts`, `blocks.ts` (`telegram_output` config), shared `InboundEvent` schema | connector outbound tests (keyboard/callback/media-method mapping), mapper tests (callback_query), engine adapter test |
| 2 ✅ (2026-10-03) | same + `media.ts` (new kinds), `mapper.ts` (rich inbound + `poll_answer`), catalog (`kind`/`*Config`/`pin`/`forwardTo`/`replyTo`/`mediaGroup` on `telegram_output`), `LISTEN_KINDS` + bindings tree | poll/album/contact mapping, structured sends, forward/pin, channel-id parse |
| 3 ⬜ | per-feature mini-specs then same layers | per-feature |

This file continues to be the source of truth for the Telegram connector; §12+ (build plans
for tiers) are appended here per tier, in order.