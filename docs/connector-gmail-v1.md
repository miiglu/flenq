# Flenq — Gmail connector (v1)

> Skeleton — **research pending before authoring the full spec** (pattern:
> `docs/connector-telegram-v1.md`). Captures decisions already made.

---

## 1. Goal

Gmail as **both** a channel (`chat_input`/`chat_output` with `channel: "gmail"` — a user's
inbox threads as conversation sessions) **and** an action surface (send / read / search /
label: engine blocks + agent tools), plus **AI actions** (compose/draft/classify) that need
no separate auth (they are an engine AI block wired to the Gmail adapter).

## 2. Credential model (decided)

- **Central Google OAuth app we register** (recommended default):
  - Scopes: `gmail.send` + `gmail.readonly`/`modify` (send + read + change labels; keep
    `gmail.send` for a send-only variant).
  - Central app (per Flenq account) with a redirect URL on our domain → user authorizes →
    **refresh token stored per account** in the `secrets` backend (encrypted); access
    tokens minted at runtime via the central `clientId`/`clientSecret`.
  - `connection` config: `kind:"central"`, `email`, `redirectUrl`, `scopes`.
- **BYO fallback:** user provides their own GCP `clientId` + `clientSecret` +
  `refreshToken` (`kind:"byo"`); redirect URL set in their own GCP console.
- **No extra auth for AI actions** — the engine AI block formats the message; the Gmail
  adapter only transports it.

## 3. Design notes (to flesh out)

- Ingress via **Google Pub/Sub push** to a single-platform topic that fans out to per-user
  push endpoints, or per-user push to `https://gmail.flenq.app/webhooks/<connectionId>` →
  verify the push token (`X-Goog-Resource-State`, ack claim) → **`gmail.users.watch`**
  `topicName` must exist (one per user or one shared with fan-out by mailbox historyId).
  Then `users.messages.list`/`get` on the `historyId` delta.
  - `event_id = gmail:<historyId>:<messageId>`; `session_id = gmail:<threadId>`.
- Egress: `users.messages.send` (raw RFC822 or `message/` parts); attachment download →
  R2 for inbound media (`MediaAttachment`).
- Labels: `users.threads.modify` (`addLabelIds`/`removeLabelIds`) as an action block.
- **Quota:** Gmail API per-user quotas (~250 req/user/s, generous; push throughput) →
  per-connection rate limiter in the `_OUT` consumer.
- Same build pattern (P1–P5): `packages/connectors` (gm client/oauth + pubsub verify +
  history→event mapper + zod), `apps/connectors/gmail` (push route, GM_IN/GM_OUT queues +
  consumers, `/send`, `/health`, `watch`/`stop` lifecycle on install), engine `chatAdapter`
  `gmail` branch + `GMAIL_CONNECTOR` service binding, Connect-Gmail UI
  (OAuth redirect flow), tests + docs.

## 4. Open research before full spec

- Google Pub/Sub push delivery format + batch/`X-Goog-*` headers; `users.watch`
  historyId semantics, ordering, and the 1-topic push fan-out pattern; message vs thread
  raw extract→`InboundEvent` mapping (nested parts, inline images, quoted tails);
  send semantics (thread id, references, drafts); OAuth consent-screen requirements for a
  central app + current Gmail API scopes/limits; push dedupe (historyId is the cursor, but
  exact resume semantics need the docs).