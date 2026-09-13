# Flenq — Standalone chat: page + widget + branding (v1 phase plan)

> Planning capture — combines the previously-scoped **"full Claude-style public chat page"**
> discussion with the related docs, now including the **embed widget** and the **settings/
> branding page** that configure both. User recap (2026-09-13): a Claude-style chat with
> history; public/private (allowlist/custom domain); tools/connectors per configuration;
> voice + real-time voice; a separate `tts` block; and an embed widget the user can drop on
> their own website anywhere, **branded** for their chat — not just a full page.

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
- **Visitors see only the finished UI.** Page and widget are white-label: residents never see
  the blocks, tools, config, keys, or agent internals. The tools **whitelist** is a
  behind-the-scenes cap on what the agent may use — invisible to visitors.
- **Public / private by choice.** Public = anyone with the link; private = allowlisted users
  (platform ids or emails) + optional custom domain.
- **Auth is flow-level, NOT a Flenq signup system.** Flenq does not register end users. If the
  automation needs identity, the builder adds an auth/verify block to the flow (API key, PIN/
  OTP, allowlist check, or the business's own login via `http_request`). The chat stays
  anonymous to Flenq; verification is whatever the flow implements.
- **Flenq is the platform, the flow is the product.**

## 2. Delivery — the same chat, three hosts

One shared chat component (`FlenqChat`) is mounted in three places, all fed by the same
engine + `ChatSession` socket, all themed by one **page config**:

1. **Full-page chat** — `yourapp/chat/<pageId>`, Claude-style canvas, unauthenticated for
   public pages, bound to a deployed agent instance.
2. **Embed widget** — a script/iframe bubble (Intercom-style) the builder pastes on their
   own website anywhere; a floating launcher opens a branded panel backed by the same session.
3. **Settings / branding page** (platform, builder auth) — "Publish & brand your chat":
   binds the agent, picks which surfaces are enabled, edits **brand** with a live preview of
   both page + widget, controls behavior/tools/visibility, and generates the embed snippet.

## 3. The chat interface (how it looks)

### 2.1 Full page
- Centered, max-width (~720px) card on a subtle brand-tinted background; header band carries
  the **avatar/logo + chat name + status dot**, brand color, and a "powered by Flenq" link
  (removable via branding).
- **Empty state:** greeting bubble (configurable message) + a row of **suggested prompt chips**
  (from config) that send on click.
- **Message list:** user = right-aligned brand-colored bubbles; assistant = left with avatar,
  streaming text rendered **partial-as-incomplete → final-complete** (engine `stoppedByUser`
  semantics), faded **reasoning** block above the reply, inline **tool cards** (running → ✓/⚠,
  click-to-expand), **media cards** (image/voice/video/file), markdown via `FormattedText`,
  per-message copy/share.
- **Composer:** rounded input, Enter to send, **Send → Stop swap** while a turn runs, plus
  attach (media on) and mic (voice on) buttons.

### 2.2 Embed widget
- **Floating launcher** (bottom-right default) — brand avatar/logomark + unread dot; opens a
  slide-up panel (~380×600, rounded corners, brand header with name/avatar/close/refresh,
  same message list, thin composer; optional mobile full-screen).
- **Mount:** config + snippet. Script form:
  `FlenqChat.init({ pageId, position, labels, theme })` via a single `<script>` tag;
  iframe fallback `https://<app>/embed/<pageId>` for sites that block scripts.
- **Token + origin:** widget mounts at runtime, calls `POST /chat/sessions` with its `pageId`
  + `Origin`; the engine checks the **allowed-domains allowlist** and mints a guest session
  token → `ChatSession` DO. Off-allowlist hosts get a polite "chat not enabled on this domain".

### 2.3 Settings / branding page
Left = sections, right = **live preview** applying the brand to BOTH page and widget in real
time:
- **Agent & delivery** — bind `flowId`; enable full page and/or widget; page URL display.
- **Brand** — chat name, avatar/logo upload, **primary/secondary/background/text colors**,
  corner radius, greeting + welcome message, suggested prompts, "powered by Flenq" on/off.
- **Behavior** — media on/off, voice on/off, quick replies, reasoning show/hide.
- **Tools & connectors** — per-page **tool whitelist** ("connect tools/connectors per
  configuration"): checkboxes over the catalog/registry (`web_search`, `browser`, `data_store`,
  `http_request`, media/gen, connector blocks…); applied at executor construction.
- **Visibility** — public / allowlist (platform users or emails) / **custom domain**; private
  pages gate session minting + serving.
- **Embed** — generated snippet (copy button), position/size/labels, allowed-domains list.
- **Publish** — Deploy/Stop (attach ≠ live, §4); status badge `draft → live`.

## 4. Already built that carries forward

- ✅ `ChatSession` DO — WebSocket, persisted history (cap 100, replay on reconnect), `sendEvent`
  streaming passthrough, heartbeat, handoff mailbox, cancel mailbox.
- ✅ `ChatAdapter` `web-chat` branch + inbound event path.
- ✅ ChatPanel client pieces — reconnect/backoff, optimistic bubbles, streaming, tool cards,
  markdown, Send→Stop, heartbeat.
- ✅ Deploy lifecycle primitives (`instanceMode:"deploy"`, park/resume, pause/start/dispose).
- ✅ Live-voice pipeline (STT/TTS via Agents SDK `withVoice`, from `voice-builder-v1.md`).

**Not yet built (this phase adds):** the standalone `ChatPage` host, the **widget host +
snippet URL**, session-minting route, chat **publish verb**, gating (allowlist/domain), the
**settings/branding page**, tool whitelist filter, media upload/render path, `tts` block, and
both voice tiers.

## 5. Deploy/publish (attach ≠ live)

Separate **Deploy verb** on the settings page (same semantics as
`connector-telegram-v1.md` §9): save config = **draft/attached — chat not live**; **Deploy**
provisions the parked always-on instance `flow-<agentId>` (`instanceMode:"deploy"` chat
re-arm); **Stop** deactivates it (page/widget offline, config + brand kept). Both surfaces
share one deployed instance, minting per-visitor sessions `flow-<agentId>-<sessionId>`.

## 6. Voice & TTS (same phase, tiered)

- **Tier 1 — voice notes:** mic → `MediaRecorder` webm → `POST /media/upload`
  (`kind:"voice"`) → Whisper transcript = inbound message → agent turn → optional voice reply
  via the **`tts` block** (media-and-voice §6 model).
- **`tts` block (separate catalog block):** props `text` (Dynamic), `model` (default Workers
  AI `@cf/deepgram/aura-1`), `voice`, `saveToStorage: true` → `MediaAttachment` `kind:"voice"`;
  usable in any flow, not just chat; also registered as an agent tool.
- **Tier 2 — real-time voice (beta):** a `voice` DO per call running the Agents SDK
  STT→agent→TTS pipeline, **bridged into the `ChatSession` DO** (a live call is a chat
  session with history). WebRTC over WS, no SFU.

## 7. Engine & web touchpoints

| Layer | Change |
|---|---|
| `apps/engine` routes | `POST /chat/sessions` (mint + origin check), `GET /chat/<pageId>` config, `/embed/<pageId>` widget host, gating middleware |
| `apps/engine` deploy | chat publish verb on `controlInstanceService` (parked instance + resume; attach≠live) |
| `apps/engine` adapters | chat re-arm keep-alive; media `Range` (media-and-voice §1) |
| `packages/shared` catalog | `tts` block; `chat_input.media`; tool-whitelist schema on page config |
| `packages/engine` executors | `tts` executor → TTS adapter → R2; whitelist filter in `buildRegistry` |
| `apps/engine` registry/env | register `tts`; TTS provider/models |
| `apps/web` | `FlenqChat` shared component (themed), `ChatPage`, widget runtime + snippet, settings/branding page w/ live preview, media cards + recorder |

## 8. Build order

- **Phase 1a — page + widget core:** `FlenqChat` shared component (theming), `ChatPage`,
  `POST /chat/sessions`, publish verb, **public** visibility.
- **Phase 1b — widget + embed:** snippet/iframe host, launcher panel, allowed-domains, origin
  check, copy-code surface.
- **Phase 1c — settings/branding page:** publish page UI (brand + live preview, behavior,
  tools/connectors whitelist, visibility, embed config), then gating: allowlist + custom domain.
- **Phase 2 — voice Tier 1:** upload path + recorder + Whisper seam + `tts` block + voice cards.
- **Phase 3 — real-time voice (beta):** `voice` DO bridge + WebRTC.

## 9. Open decisions (answer before each phase)

- **Allowlist identity:** platform user ids, email list, or magic link? (Proposal: platform ids
  + optional email allowlist.)
- **Custom domain mechanics:** Worker custom-domain per chat vs one Worker + per-page host rules.
- **`tts` as agent tool:** expose immediately (like `image_gen`) or block-only first?
- **Widget theming depth:** CSS vars + preset themes vs full custom CSS? (Proposal: CSS vars +
  presets, custom CSS later.)
- **Tools whitelist storage:** JSON on the page config row, or a resolved per-page registry
  snapshot at deploy?

## 10. References
- `docs/chat-features-v1.md` §3 — three-surface delivery + launch config page (this phase
  executes it).
- `docs/connector-web-chat-v1.md` — remaining widget/session/streaming gap list.
- `docs/media-and-voice-v1.md` — media model, upload path, voice tiers, `tts` seam.
- `docs/connector-telegram-v1.md` §9 — attach ≠ deploy lifecycle.
- `docs/voice-builder-v1.md` — Agents SDK live-voice pipeline for Tier 2.