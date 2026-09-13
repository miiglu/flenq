# Flenq — Standalone chat: page + widget + branding (v1 phase plan)

> Planning capture — combines the previously-scoped **"full Claude-style public chat page"**
> discussion with the related docs, now including the **embed widget**, the **settings/
> branding page**, and the **conversations model** (resume, sidebar, AI titles). User recap
> (2026-09-13): a Claude-style chat with history; public/private (allowlist/custom domain);
> tools/connectors per configuration; voice + real-time voice; a separate `tts` block; an
> embed widget users drop on their own website anywhere, **branded** — and **conversations
> just like Claude**: resume the current thread, open new chats in parallel, and a sidebar of
> past conversations with AI-generated titles.

Related: `docs/chat-features-v1.md` §3/§5 (three-surface delivery + launch config page),
`docs/connector-web-chat-v1.md` §3 (frontend gap list), `docs/media-and-voice-v1.md`
(media model, voice tiers, TTS), `docs/connector-telegram-v1.md` §9 (attach ≠ deploy
lifecycle), `docs/voice-builder-v1.md` (Agents SDK live-voice pipeline),
`docs/architecture.md` §7.11, `docs/spec.md` §3.9.

Status legend: 🟡 planned · ⬜ not built · ✅ built

---

## 1. Vision & boundaries (locked 2026-09-13)

**Flenq = build-your-own chat agent — any automation, branded, gateable, embeddable.** Users
build + customize their agent on Flenq instead of depending on off-the-shelf chatbots; the
chat is one surface of the general automation canvas.

- **Not a re-skin of popular chatbots.** The chat is a flow; the same canvas (`agent`, tools,
  connectors, `data_store`, `run_code`) powers WhatsApp/Telegram/SMS/web/voice. Build once,
  publish anywhere; no vendor lock-in.
- **Chat runs any automation.** The `agent` block calls the flow's tools; chat is the front
  door to whatever automation the builder wired.
- **Publish path:** flow with `chat_input`/`chat_output` on `web-chat` → **Deploy** → live
  URL. Editing/saving = **draft (attach ≠ live)** and never exposes live traffic (per
  `connector-telegram-v1.md` §9 semantics).
- **Visitors see only the finished UI.** Page and widget are white-label: visitors never see
  the blocks, tools, config, keys, or agent internals. The tools **whitelist** is a
  behind-the-scenes cap on what the agent may use — invisible to visitors.
- **Public / private by choice.** Public = anyone with the link; private = allowlisted users
  (platform ids or emails) + optional custom domain.
- **Auth is flow-level, NOT a Flenq signup system.** Flenq does not register end users — the
  visitor identity on public pages is an **anonymous cookie**, and verification (if the
  automation needs it) is an auth/verify block inside the flow.
- **Conversations are the product surface.** Claude-style: resume a thread, open new chats in
  parallel, and a sidebar of past conversations with AI-generated titles. No localStorage —
  identity is a server-issued anonymous cookie; everything else is server-side.
- **Flenq is the platform, the flow is the product.**

## 2. Delivery — the same chat, three hosts

One shared chat component (`FlenqChat`) is mounted in three places, all fed by the same
engine + `ChatSession` socket, all themed by one **page config**:

1. **Full-page chat** — `yourapp/chat/<pageId>`, Claude-style conversation app (sidebar +
   thread), unauthenticated for public pages, backed by per-conversation instances.
2. **Embed widget** — a script/iframe bubble (Intercom-style) the builder pastes on their
   own website anywhere; a floating launcher opens a branded panel backed by the same
   conversation model.
3. **Settings / branding page** (platform, builder auth) — binds the agent, enables surfaces,
   edits **brand** with a live preview, controls behavior/tools/visibility, and generates the
   embed snippet.

## 3. The chat interface (how it looks)

### 3.1 Full page
- **Conversation shell:** left **sidebar** (collapsible on mobile) listing the visitor's
  conversations with AI titles + a **New chat** button; the right side is the active thread.
  Switching conversations re-opens that thread (WS replay from its DO).
- **Thread:** centered max-width (~720px) card on a subtle brand-tinted background; header
  band carries the **avatar/logo + chat name + status dot**, brand color, "powered by Flenq"
  (removable via branding). **Empty state:** greeting bubble (configurable) + **suggested
  prompt chips** (from config).
- **Message list:** user = right-aligned brand-colored bubbles; assistant = left with avatar,
  streaming text rendered **partial-as-incomplete → final-complete** (`stoppedByUser`
  semantics), faded **reasoning** block, inline **tool cards** (running → ✓/⚠, click-to-expand),
  **media cards** (image/voice/video/file), markdown via `FormattedText`, per-message copy/share.
- **Composer:** rounded input, Enter to send, **Send → Stop swap** while a turn runs, plus
  attach (media on) and mic (voice on) buttons. Lazy mint: a conversation only provisions its
  deploy instance on the **first send**.

### 3.2 Embed widget
- **Floating launcher** (bottom-right default) — brand avatar/logomark + unread dot; opens a
  slide-up panel (~380×600, brand header with name/avatar/close/refresh, same message list,
  thin composer; optional mobile full-screen). Conversation model shared with the page.
- **Mount:** config + snippet. Script form: `FlenqChat.init({ pageId, position, labels,
  theme })` via one `<script>`; iframe fallback `https://<app>/embed/<pageId>`.
- **Token + origin:** the widget calls the conversation endpoints with `pageId` + `Origin`;
  the platform checks the **allowed-domains** allowlist before minting, and issues the visitor
  cookie. Off-allowlist hosts get a polite "chat not enabled on this domain".

### 3.3 Settings / branding page
Left = sections, right = **live preview** applying the brand to BOTH page and widget:
- **Agent & delivery** — bind `flowId`; enable full page and/or widget; page URL display.
- **Brand** — chat name, avatar/logo upload, **primary/secondary/background/text colors**,
  corner radius, greeting + welcome message, suggested prompts, "powered by Flenq" on/off.
- **Behavior** — media on/off, voice on/off, quick replies, reasoning show/hide.
- **Tools & connectors** — per-page **tool whitelist** ("connect tools/connectors per
  configuration"): checkboxes over the catalog/registry; applied at executor construction.
- **Visibility** — public / allowlist (platform users or emails) / **custom domain**; private
  pages gate conversation serving.
- **Memory** — the flow's memory scope for this page: thread-local (default),
  agent-shared, or visitor-scoped.
- **Embed** — generated snippet (copy button), position/size/labels, allowed-domains list.
- **Publish** — Deploy/Stop (attach ≠ live, §6); status badge `draft → live`.

## 4. Conversations & identity (Claude-style — this build adds)

### 4.1 Identity: anonymous cookie, no localStorage
- The platform issues a long-lived **HttpOnly `flenq_visitor` cookie** (Secure, SameSite=Lax)
  on the page domain the first time a visitor loads a chat. It is the stable anonymous id
  used to list/resume *that browser's* conversations. No signup, no localStorage.
- On private/allowlisted pages the cookie id is ignored in favor of the allowlisted identity.

### 4.2 Conversation model
- `chat_conversations` (API D1): `id` (crypto uuid), `page_id`, `visitor_id` (cookie), `title`
  (nullable — AI-generated), `created_at`, `updated_at`. The thread list for a page =
  `WHERE page_id = ? AND visitor_id = ? ORDER BY updated_at DESC`.
- **Each conversation maps to its own deploy instance** `flow-<agentId>-<conversationId>`,
  provisioned **lazily on the first send** (a fresh thread costs nothing until used). The
  `ChatSession` DO keyed on that id carries the WS + the last-100 history buffer → resume =
  reconnect + history replay.
- **Endpoints (public, cookie-gated):**
  - `POST /pages/:pageId/conversations` → new thread (returns conversation id; instance not
    provisioned yet).
  - `GET /pages/:pageId/conversations` → sidebar list (AI titles; placeholder "New chat" until
    a title exists).
- **First-turn signal:** the first inbound event a conversation instance ever processes carries
  `isNewConversation: true` + a `conversationId` global — the flow/prompt decides whether to
  greet vs. continue a returning thread.

### 4.3 AI titles
- After the first user+assistant exchange in a fresh conversation, the engine labels it
  ("headline ≤ 6 words describing this chat", Workers AI, fast model) via a best-effort
  internal service call; the title lands on the `chat_conversations` row, never blocking the
  reply. Listing fills `title ?? "New chat"`.

### 4.4 Conversation memory
Layered — the "memory" a conversation has:
- **Working context:** the turn prompt rebuilt from transcript, trimmed to the model's context
  budget (history-trim logic).
- **DO history buffer:** last-100 messages persisted for UI replay/resume (not the model's
  memory).
- **Durable memory (`memory` block / agent `memoryKey`)** — the real long-term store
  (`mem:` in MemoryDO + Vectorize). Scopes:
  - `session` (default) → `mem:flow-<agentId>-<conversationId>` — **one store per thread**
    (isolated; refresh/new chat = fresh).
  - `agent` → `mem:<agentId>` — the agent remembers the user **across all conversations**
    of the flow. On a public page this is visitor-agnostic (shared by everyone).
  - `visitor` → `mem:<visitorId>` — **(new, this phase)** the agent remembers the *same
    visitor* across their conversations, but not other visitors (needs a `visitorId` global)
    + custom string = verbatim scope.
- The builder picks the scope on the canvas / settings; default stays thread-local so visitors
  never share memory unless opted in.

## 5. Already built that carries forward

- ✅ `ChatSession` DO — WebSocket, persisted history (cap 100, replay on reconnect), `sendEvent`
  streaming passthrough, heartbeat, handoff mailbox, cancel mailbox.
- ✅ `ChatAdapter` `web-chat` branch + inbound event path.
- ✅ ChatPanel client pieces — reconnect/backoff, optimistic bubbles, streaming, tool cards,
  markdown, Send→Stop, heartbeat (mirrored in the shared `useChatSession` runtime).
- ✅ Deploy lifecycle primitives (`instanceMode:"deploy"`, park/resume, pause/start/dispose).
- ✅ Live-voice pipeline (STT/TTS via Agents SDK `withVoice`, from `voice-builder-v1.md`).
- ✅ Page backend foundation (this session): `page_config` table (migration 0008), page
  repo/service/route (`POST/PUT /chat/pages…`, `…/publish`, `…/unpublish`, public `GET`),
  attach ≠ live semantics, lazy per-conversation mint primitives. API tests 137/137.

**Not yet built (this phase adds):** the conversations model above (table 0009 + endpoints +
cookie + titles + `visitorId` scope), the shared `FlenqChat` component + sidebar, `ChatPage`
route, widget host + snippet, settings/branding page, tool whitelist filter, media upload/
render path, `tts` block, and both voice tiers.

## 6. Deploy/publish (attach ≠ live)

Separate **Deploy verb** on the settings page (same semantics as
`connector-telegram-v1.md` §9): save config = **draft/attached — chat not live**; **Deploy**
flips the page live (conversation endpoints begin minting); **Stop** takes it offline (config +
brand kept). Each conversation provisions its own deploy instance `flow-<agentId>-<conversationId>`
lazily on first send; no shared parked base instance is required for chat.

## 7. Voice & TTS (same phase, tiered)

- **Tier 1 — voice notes:** mic → `MediaRecorder` webm → `POST /media/upload`
  (`kind:"voice"`) → Whisper transcript = inbound message → agent turn → optional voice reply
  via the **`tts` block** (media-and-voice §6 model).
- **`tts` block (separate catalog block):** props `text` (Dynamic), `model` (default Workers
  AI `@cf/deepgram/aura-1`), `voice`, `saveToStorage: true` → `MediaAttachment` `kind:"voice"`;
  usable in any flow, not just chat; also registered as an agent tool.
- **Tier 2 — real-time voice (beta):** a `voice` DO per call running the Agents SDK
  STT→agent→TTS pipeline, **bridged into the `ChatSession` DO** (a live call is a chat
  session with history). WebRTC over WS, no SFU.

## 8. Engine & web touchpoints

| Layer | Change |
|---|---|
| `apps/api` DB | `chat_conversations` (migration 0009) |
| `apps/api` routes | cookie middleware (`flenq_visitor`), `POST/GET /chat/pages/:pageId/conversations`, title fill |
| `apps/api` deploy | publish verb already on `page_config` (this session); conversations mint lazily via `createInstanceService` |
| `apps/engine` routes | `POST /internal/chat-title` (Workers AI label), used by API on first turn |
| `apps/engine` inbound | `isNewConversation` + `conversationId` globals on web-chat first events |
| `packages/engine` memory | `visitor` scope in `resolveMemoryScope` (`mem:<visitorId>`) |
| `packages/shared` catalog | `tts` block; tool-whitelist schema on page config |
| `apps/web` | shared `useChatSession` runtime, `FlenqChat` + sidebar, `ChatPage`, widget runtime + snippet, settings/branding page, media cards + recorder |

## 9. Build order

- **Phase 1a — conversations core:** `chat_conversations` table + cookie + conversation
  endpoints; AI-title internal route; `visitor` memory scope + `isNewConversation`; shared
  `useChatSession` runtime; `FlenqChat` component + sidebar; `ChatPage` route; **public**
  visibility.
- **Phase 1b — widget + embed:** snippet/iframe host, launcher panel, allowed-domains, origin
  check, copy-code surface.
- **Phase 1c — settings/branding page:** brand + live preview, behavior, tools/connectors
  whitelist, visibility, embed config; then gating: allowlist + custom domain.
- **Phase 2 — voice Tier 1:** upload path + recorder + Whisper seam + `tts` block + voice cards.
- **Phase 3 — real-time voice (beta):** `voice` DO bridge + WebRTC.

## 10. Open decisions (answer before each phase)

- **Allowlist identity:** platform user ids, email list, or magic link? (Proposal: platform ids
  + optional email allowlist.)
- **Custom domain mechanics:** Worker custom-domain per chat vs one Worker + per-page host rules.
- **`tts` as agent tool:** expose immediately (like `image_gen`) or block-only first?
- **Widget theming depth:** CSS vars + preset themes vs full custom CSS? (Proposal: CSS vars +
  presets, custom CSS later.)
- **Tools whitelist storage:** JSON on the page config row, or a resolved per-page registry
  snapshot at deploy?
- **Visitor cookie lifespan:** 1y rolling vs session-only? (Proposal: 1y, rolling on activity.)

## 11. References
- `docs/chat-features-v1.md` §3 — three-surface delivery + launch config page (this phase
  executes it).
- `docs/connector-web-chat-v1.md` — remaining widget/session/streaming gap list.
- `docs/media-and-voice-v1.md` — media model, upload path, voice tiers, `tts` seam.
- `docs/connector-telegram-v1.md` §9 — attach ≠ deploy lifecycle.
- `docs/voice-builder-v1.md` — Agents SDK live-voice pipeline for Tier 2.