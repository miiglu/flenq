# Flenq — WhatsApp connector (v1)

> Skeleton — **research pending before authoring the full spec** (pattern:
> `docs/connector-telegram-v1.md`). Captures decisions already made.

---

## 1. Goal

`chat_input`/`chat_output` with `channel: "whatsapp"` over the **Meta WhatsApp Cloud
API** (the only supported path for user-owned numbers).

## 2. Credential model (decided)

**We register nothing on Meta — the user provides everything** from their own Meta
Business Manager (BYO):

- `systemUserToken` — Meta Business Manager **System User token** (secret).
- `phoneNumberId` + `businessAccountId` — non-secret connection config.
- `webhookVerifyToken` (secret) — the `verifyToken` configured on the Meta webhook
  subscription; our inbound verification for `X-Hub-Signature-256` uses
  `sha256(HMAC(key=appSecret, body))` **plus** the challenge/`hub.mode` handshake.

Meta sends updates to an HTTPS endpoint we own; the number's webhook must be set by the
user in their Meta dashboard (point it at
`https://whatsapp.flenq.app/webhooks/<connectionId>`). Outbound: `POST /<phoneNumberId>/messages`
(JSON) → `https://graph.facebook.com/v<api>/<phoneNumberId>/messages`.

## 3. Design notes (to flesh out)

- Ingress: `messages` webhook kinds `text` / `image` / `audio` / `document` / `video` /
  `voice` / `sticker` (+ template/status updates: ack delivery, ignore non-message) →
  `event_id = wa:<message_id>`, `session_id = wa:<from phone>`, media via
  `retrieveMedia(id)` (Bearer token, graph) then R2.
- Egress: text (`messaging_product: whatsapp`, `type:text`) and media (`type:image|document…`
  with R2-uploaded `/media/{key}` fetch → multipart `file`); message-id-linked statuses
  surfaced (optional).
- **Channel quota/limit**: per phone-number send tier (~1k msgs/day for unverified
  numbers, 250 unique conversations/24h) → enforce per-connection daily counters, surface
  in the Connect UI.
- Webhook **verification handshake** must respond to `hub.challenge` on the GET route; the
  `hub.verify_token` must equal the stored `webhookVerifyToken`.
- Same build pattern (P1–P5) and contracts: `packages/connectors` (wa client + verify +
  mapper + zod), `apps/connectors/whatsapp` (webhook route, WA_IN/WA_OUT queues +
  consumers, `/send`, `/health`), engine `chatAdapter` `whatsapp` branch +
  `WHATSAPP_CONNECTOR` service binding, Connect-WhatsApp UI, tests + docs.

## 4. Open research before full spec

- Current Graph API version + message endpoint field shapes; media upload/download URL +
  size caps; message-status (delivered/read) webhook kinds; template-message send
  requirements (approved templates, language/param placeholders); interactive message
  (button/list) inbound level support; attestation/app-secret rotation flows.