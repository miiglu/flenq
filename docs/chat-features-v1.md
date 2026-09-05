# Flenq — Web Chat Feature Plan (v1)

> Planning capture — agreed **before** building. Status updated 2026-09-05: **tool cards,
> chat-side handoff Approve/Deny, and WS heartbeat are now BUILT** (§4.1, §4.6, §4.7). The
> rest of the workspace slice remains as designed (pending/not built). Scope is split into
> **workspace** (in-editor preview, build now) and **standalone/embed** (post-deploy, build
> later). See build status in `docs/PROGRESS.md`; the browser-side of the same session in
> `docs/browser-live-view-and-stream-v1.md`.

Related: `docs/adapters-checklist.md` §2 (ChatAdapter/DO), `docs/architecture.md` §7.11,
`docs/spec.md` §3.9, `docs/PROGRESS.md` §5.

---

## 1. Why this is happening

- **Goal:** build several templates (to seed the marketplace/library).
- Testing some templates (the `prod-agent` / conversation ones) requires exercising a
  chat-shaped flow — hence web chat.
- Web chat is **one channel** of a general automation platform, not a product headline
  (see `spec.md` pillars). The rich chat here is a tool to **test agents** first, and a
  **reusable chat surface** for chat-type flows later.

## 2. What exists today (baseline)

All in the editor workspace — `apps/web/app/components/editor/ChatPanel.tsx` + the engine
chat adapter + `ChatSession` DO (`apps/engine/src/durable/chat-session.ts`):

- **Delivery:** live WebSocket to the per-session `ChatSession` DO (auto-reconnect w/
  backoff), with HTTP fallback.
- **Thread:** optimistic user bubbles, live streaming answer, faded reasoning (chained
  CoT), thinking indicator, markdown via `FormattedText`, copy/share per message.
- **History:** capped 100/session, persisted in the DO; late joiners receive it.
- **Media:** *renders* assistant-sent media (images/files) as cards (outgoing only).
- **Instance model:** one chat session per run/instance in the workspace (sessionId ==
  run instance id). No cross-user collision in the editor path.

**Not yet:** media/file/voice *send*, feedback, quick replies, channel
selector, real connector Workers, standalone page/embed code, multi-user deploy isolation.

**Now built (2026-09-05):** structured **tool cards** (§4.1), chat-side **handoff
Approve/Deny** for browser HITL (§4.6), and a 30s **WS heartbeat** for socket stability (§4.7).

## 3. The full goal (for context — most of this is post-deploy)

The end state is **two delivery surfaces** off one deployed chat agent:

1. **Full-page standalone chat** (Claude-style) — `yourapp/chat/<agent>`, unauthenticated
   for the business's visitors, bound to a specific deployed agent instance.
2. **Embed widget** — a config + embed `<script>`/iframe (Intercom-style bubble) the
   business pastes on their website, backed by the same desired agent + config.

Both share the same engine + `ChatSession` socket. A **launch config page** on the platform
lets the builder pick the agent, pick the **feature/widget config** (media/voice on-off,
channel, colors, name, attached knowledge base, suggested prompts), then either host the
full page or generate the embed snippet.

**Blocker:** both surfaces need a live **deployed** agent (deploy isn't built yet). So the
standalone/embed layer is post-deploy. The **workspace** slice below is buildable now and
carries over to both surfaces later.

## 4. Scope — workspace slice (build after confirm)

Build these in the editor chat preview now:

### 4.1 Tool / function calls surfaced in chat (engine + UI) — ✅ BUILT
- Engine: the `agent` executor emits a structured `{type:"tool", id, name, args, status:
  "running"|"ok"|"error", summary?, error?}` event (for tools and callables; **replaces** the
  legacy `status:"tool"` `status` event). Full design: `browser-live-view-and-stream-v1.md` §3b.
- `ChatSession DO`: passes `tool` events through broadcast (ephemeral, not persisted — same
  rule as `status`/`stream`).
- UI (`ChatPanel.tsx`): compact **tool cards** between messages and reasoning — name, status
  spinner/✓/⚠, humanized summary line, click-to-expand JSON args. Upsert-by-id; cleared on
  send + clearChat. Empty-state condition includes `tools.length===0`.
- **Why now:** makes the agent's tool usage *visible and testable* — required to evaluate
  template quality. Carries directly into the standalone page.

### 4.2 Quick replies / suggested actions (UI + light engine)
- Agent can expose quick replies; UI renders clickable chips that either inject a preset
  message or call a named callable (via a reserved envelope, e.g. `{action:"call",
  name, args}` that the flow's `chat_input` surfaces as `payload`).
- **Why now:** templates (support/lead/booking) benefit from guided conversations.

### 4.3 Media display hardening (UI)
- Clean render for file/voice attachments the assistant returns (icon, name, size, audio
  player for voice, click-to-open image).
- **Why now:** cheap, improves the testing loop.

### 4.4 Feedback (per message) (UI + storage)
- Thumbs up/down on assistant messages; write to journals (engine) so template quality can
  be reviewed, and so it can later feed training/eval.
- **Why now:** direct signal for the "build several templates" goal.

### 4.5 Channel-aware composer — clarifying *how this works*
**Channels are already "connected blocks":** `chat_input` and `chat_output` each carry a
`channel` config field (`web-chat | whatsapp | gmail | email | telegram | sms`); a user wires
them on the canvas, and the engine's `ChatAdapter.send()` dispatches by that channel. So there
is **no separate "channel" concept to build** — editing the block's own property *is* the
mechanism, and the inspector already does it.

The only genuinely useful *addition* for testing is a **preview-only override**:
- When testing a template wired for, say, `whatsapp` but only `web-chat` is live, the chat
  preview lets you send as if the configured channel's message arrived. It overrides
  `chat_input.channel` **for the test input only** and never rewrites the canvas wiring
  (the flow's stored channel config stays intact).
- Defaults to the block's own `channel` config when present; web-chat otherwise.

**Non-goals (excluded):** runtime channel-agnostic switching, and any new channel entity —
channels remain block config on the canvas.
- **Why now:** lets you test multi-channel templates without building connector Workers yet.

### 4.6 Handoff: chat-side Approve/Deny for browser HITL — ✅ BUILT
Browsing agent needs a human review before an irreversible step (checkout/publish/send).
User can approve **or** deny from the chat thread (in addition to the native Live View
controls). Mechanics — Cloudflare Workflows only delivers `sendEvent` at `waitForEvent`
(never mid-step), so the chat click can't interrupt `handoff()` directly:
- `ChatPanel` button sends a **control frame** `JSON.stringify({kind:"handoff", action:
  "approve"|"deny"})` over the WS.
- `ChatSession` DO routes it to `applyHandoffControl` → **stores the decision** in a
  `handoff_decision` mailbox (DO storage) + broadcasts `{type:"handoff", status:"decided",
  action}` back to the panel.
- Adapter `handoff(instructions?, timeoutMs?, sessionId?)` clears stale decisions, then
  **races** the native `Cloudflare.handoffComplete` event vs a 1s poll of the mailbox vs
  timeout — first wins. Approve → `success:true, reason:"approved-by-chat"`; Deny → `success:
  false, reason:"denied-by-chat"`.
- UI card: "Human review needed" + instructions + **Approve** (primary) / **Deny**
  (`danger--ghost`); settles to "Approved — resuming…"/"Denied — stopping this step…".
- Mailbox RPCs on `ChatSessionStub`: `setHandoffDecision` / `getHandoffDecision`
  (read-and-clear) / `clearHandoffDecision`. Tests in `apps/engine/tests/chat-session.test.ts`.

### 4.7 WS stability — heartbeat (30s client ping) — ✅ BUILT
Sockets could die silently mid-run (no intra-turn traffic to keep CF's WS alive).
- `apps/web/app/components/editor/heartbeat.ts` — client pings text `"ping"` every 30s.
- `ChatSession` DO `setWebSocketAutoResponse("ping"→"pong")` + inbound frame guard; control
  frames routed to `applyHandoffControl`. Prevention only — no reconnect/backoff machinery.

## 5. Scope — deferred (post-deploy)

- **Media/file/voice SEND:** needs an R2 upload path (frontend picker/recorder → R2 → attach
  to the inbound message) + inbound media handling + the standalone page. Building it before
  deploy only pays off for the widget, so it waits.
- **Real connector Workers** (WhatsApp/Telegram/email): per-Worker ingress/egress. Not built;
  web-chat stays the only live channel.
- **Standalone full-page chat + embed widget + launch config page:** post-deploy.
- **Multi-user deploy isolation** (session-keyed instances `flow-<agentId>-<sessionId>`):
  part of the deploy lifecycle; the editor path already gives one session per instance.

## 6. Engine-side implications (workspace slice)

- **`packages/engine`** — `agent` executor emits a structured `type:"tool"` event (done); no
  change to the ReAct loop itself (tools already run).
- **`apps/engine`** — `ChatSession` DO forwards the new event types through broadcast only
  (non-message, not persisted) — same pattern as `status`/`stream`; routes handoff control
  frames (`{kind:"handoff", action}`) to the decision mailbox. `chat_input`/chat inbound
  accept an `action`/quick-reply payload shape.
- **Storage** — feedback writes a row/tag in journals (engine internal) keyed by
  session/message; tool + handoff events are not persisted in history (ephemeral, like status).

## 7. Non-goals / boundaries

- No new schema for chat itself (sessions stay keyed off the instance in the workspace;
  deploy adds the session→instance map later).
- No connector Workers now.
- No media upload path now.
- No standalone/embed/launch UI now.

## 8. Open decisions (answer before build)

- **Quick-reply "call a callable"** — confirm callables should be invocable from chat in v1,
  or only the message-injection form. (Blueprint b 4.1 makes the latter a pure UI win.)
- **Feedback storage** — write to engine journals only, or also a dedicated
  `feedback` tag on the session for eval? (Proposal: journals now, no new table.)
- **Tool-event verbosity** — full tool I/O in the card, or just name + status + a short
  summary line? (Proposal: summary line; full output on hover.)
- **Channel selector** — How many channels to expose in the selector for test (web-chat +
  whatsapp + email + telegram?), and should selection persist per flow? (Proposal: the 4
  documented channels, stored in the flow's chat_input channel config.)
