# Flenq — SMS connector (v1)

> Skeleton — **research pending before authoring the full spec** (pattern:
> `docs/connector-telegram-v1.md`). Captures the decided shape only.

---

## 1. Goal

`chat_input`/`chat_output` with `channel: "sms"` via a BYO SMS provider
(Twilio is the presumed default; provider-agnostic contract).

## 2. Credential model (decided)

- BYO provider: `connection` config `{ provider, phoneNumber, defaultInstanceId? }`;
  `secrets` `{ apiKey, apiSecret?, webhookToken? }`. No registration on our side.

## 3. Design notes (to flesh out)

- Ingress: provider webhook → `https://sms.flenq.com/webhooks/<connectionId>` (verify the
  provider signature / token / Twilio `X-Twilio-Signature` HMAC) →
  `event_id = sms:<message_sid>`, `session_id = sms:<from number>`, text + MMS media
  (urls → download → R2).
- Egress: provider send API (`/Messages.json` for Twilio) via the `_OUT` queue with
  per-number rate limiting; outbound number is the channel account.
- SMS sessions are number↔number; no threading metadata — memory per
  `from → to + our number` pair.
- Same build pattern (P1–P5): `packages/connectors` client/verify/mapper/zod,
  `apps/connectors/sms` (webhook route, SMS_IN/SMS_OUT queues + consumers, `/send`,
  `/health`), engine `chatAdapter` `sms` branch + `SMS_CONNECTOR` service binding,
  Connect-SMS UI, tests + docs.

## 4. Open research before full spec

- Chosen provider (Twilio status) webhook signature verification + MMS media URL
  semantics; send API payloads + rate limits/regulatory IDs; short-code vs long-code vs
  verified-number constraints per region; whether Twilio makes sense for two-way app chat
  (carrier filtering without using Conversations API).