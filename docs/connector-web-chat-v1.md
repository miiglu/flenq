# Flenq — web-chat connector (v1)

> Skeleton — mostly **already built**; this spec captures the remaining frontend +
> polish work, not a new worker.

---

## 1. Goal

`channel: "web-chat"` — the default, platform-native chat surface (no external provider,
no credentials): the flow's `chat_input`/`chat_output` renders in a browser chat widget
wired to the flow.

## 2. Implementation (already built — engine side)

- **Engine-native, NOT a connector Worker** (`connectors-v1.md` §2, `architecture.md`
  §7.11): inbound events arrive via the per-session **`ChatSession` Durable Object**
  (WebSocket upgrade + history buffer, capped 100/session, persisted), which publishes
  `InboundEvent`s (`event_id`, `instance_id` from the session → `CHAT_QUEUE` →
  `queueMessages` → resume). Outbound: `ChatAdapter.send` pushes to the session DO, which
  broadcasts over the WebSocket.
- Wired + tests: `apps/engine/src/durable/chat-session.ts`,
  `apps/engine/src/adapters/chat.ts` (`web-chat` branch),
  `apps/engine/tests/chat-adapter.test.ts`.

## 3. Remaining work (this spec = the gap list)

- [ ] **Frontend WS client** (`apps/web`) — a chat widget that connects to the
      `ChatSession` WebSocket (auth/session token), renders streaming replies + media, and
      sends the visitor's messages to the flow. This is what makes web-chat end-to-end
      (`adapters-checklist.md` §2).
- [ ] **Publishing key / embed surface** — how a site embeds the widget (`<script>` tag or
      iframe) and how a session is minted (anonymous visitor → session token → DO stub).
- [ ] **Streaming**: `sendEvent` (status/stream delta) is already supported by the adapter
      — the widget renders progressive text (partial reply as *incomplete*, final as
      complete — matches the engine's `stoppedByUser` semantics).
- [ ] **Session lifecycle**: expire/hibernate idle sessions; history replay across WS
      reconnects; message pagination (v1: last-100 buffer).
- [ ] Media: render `MediaAttachment` (image/voice/video/file) both ways; upload path for
      visitor attachments.

## 4. Contracts

Same `InboundEvent`/`Message` shapes as every channel; `session_id` = the ChatSession DO
key, `channel: "web-chat"`. No per-channel credentials (platform-native).