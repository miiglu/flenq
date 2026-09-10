# Flenq — Email connector (v1)

> Skeleton — **research pending before authoring the full spec** (pattern:
> `docs/connector-telegram-v1.md`). Email here means generic SMTP/IMAP inboxes,
> **distinct from Gmail** (which is its own OAuth-backed connector spec).

---

## 1. Goal

`chat_input`/`chat_output` with `channel: "email"`: a mailbox as a conversation session
(reply-to-thread semantics), plus send-only action blocks for arbitrary recipients
(marketing/notifications). Gmail is a separate connector (`docs/connector-gmail-v1.md`).

## 2. Credential model (decided)

- BYO mailbox creds: `connection` config `{ host, port, encryption?: ssl|starttls,
  imapHost?, imapPort?, defaultInstanceId? }`; `secrets` `{ smtpUser, smtpPassword,
  imapUser?, imapPassword? }`. No registration on our side.

## 3. Design notes (to flesh out)

- Ingress: **IMAP IDLE / polling** on a per-connection Durable Object (`EmailTrigger`),
  watching the INBOX for unseen → fetch RFC822 → parse (MIME) → normalize to
  `InboundEvent` (`event_id = email:<messageId>`, `session_id = email:<thread/references
  chain or from+subject key>`). Poll+watermark is the likely v1 (IMAP IDLE is fragile;
  poll cadence + `UIDVALIDITY` watermark); webhook ingestion isn't available for email.
- Egress: SMTP send (text + attachments from R2); threading via `In-Reply-To`/
  `References`.
- Email sessions are fuzzier than chat — reply threading and subject drift are real UX
  concerns; v1 keys memory per thread with an `email=<threadRoot>` scope and keeps the
  quoted tail trimmed.
- Same build pattern (P1–P5), but the ingress leg is a **polling DO** not a webhook:
  `apps/connectors/email` (SMTP_OUT queue, IMAP poll DO + EMAIL_IN queue), engine
  `chatAdapter` `email` branch + `EMAIL_CONNECTOR` service binding, Connect-Email UI,
  tests + docs.

## 4. Open research before full spec

- Cloudflare-friendly IMAP/SMTP client options (pure-JS over TCP/TLS — the Workers
  runtime has no `net` sockets, so likely `connect` via a TCP-over-HTTPS relay service,
  or hosted IMAP/SMTP providers' HTTP APIs: SendGrid/Postmark/SES/Resend + Zoho/Microsoft
  HTTP mail APIs — decide the transport); MIME parsing lib for Workers; IMAP
  UIDVALIDITY/watermark polling correctness; rate limits per SMTP relay.