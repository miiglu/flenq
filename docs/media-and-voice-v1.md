# Flenq — Media & Voice (v1 plan)

Design record (2026-09-05). **Planning only — nothing built.** Establishes the media/voice
domain before any code so the editor chat, the agent engine, and the future Claude-style page +
embed widget all share one model. User directive: *"let's plan this media thing fully now,
before we even do anything [that] require[s] media."*

> The two other things this complements (NOT built, kept in mind only): the **Claude-like
> full-page chat** and the **embed widget** (`docs/chat-features-v1.md` §3, §5, §8). Everything
> below is built on the carrier-agnostic ChatSession envelope, so those surfaces inherit
> upload/render/voice for free via a launch-config toggle later.

Status legend: 🟡 planned · ⬜ not built · ✅ built

**Locked decisions this session:**
- Vision inference = **both, model-dependent** — BYOK image content-blocks when a BYOK key is
  set, Workers AI vision otherwise (mirrors the current text fallback pattern).
- Stop/cancel UX = **Send → Stop swap** (recorder-style; see §8).
- **Dedicated `image_gen` and `video_gen` blocks**, separate from the existing storage `media` block.
- Agent **can return images** into the chat (from research URLs, browser screenshots, and gen blocks).

---

## 1. Media domain model (shared, single source of truth)

One normalized attachment type flows everywhere — inbound messages, agent replies, block
outputs, history, and later the standalone/embed pages:

```
MediaAttachment {
  id: string            // uuid
  kind: "image" | "audio" | "video" | "voice" | "file"
  url: string           // relative "/media/{key}" engine proxy path (or external ref)
  key?: string          // R2 key when re-hosted
  contentType: string
  size?: number
  name?: string
  durationMs?: number   // audio/video/voice
  thumbUrl?: string     // video poster, optional
  meta?: Record<string, unknown>   // e.g. prompt+model for generated media
}
```

- **Transport:** rides the existing message envelope `{ id, text, media?: MediaAttachment[] }`
  on both inbound and outbound (`ChatSession` DO already carries `media?: unknown[]`;
  ChatAdapter already forwards it). Typed as `MediaAttachment[]` (today it's `unknown[]`).
- **Identity:** `kind` is distinct from content-type so the UI/media library can special-case
  voice/video without sniffing.
- **Where it's produced:** engine blocks (`media` put, `image_gen`, `video_gen`, browser
  screenshot) and end-user uploads — one namespace, one quota, one read path.
- **External refs** (an image URL from a web_search result, a poster URL) are passed through
  as `kind:"image"` with `url` external; only engine/storage-produced media are re-hosted to R2.

### Storage / security (extends existing `StorageAdapter`)
Existing: R2 `ROOT_STORAGE` → `MediaAdapter` (`put/get/delete`), namespaced
`media/{instanceId}/{sessionId}/{n}.{ext}`, content-type whitelist, **5 MiB/object**,
**200 MiB/instance** quota, `/media/{key}` proxy read (instance-gated). Plan changes:
- **Allowlist + caps:** add audio/video types (`audio/webm`, `audio/mp3`, `audio/wav`,
  `audio/ogg`, `video/mp4`, `video/webm`) with larger per-object caps for video
  (e.g. image 10 MiB, audio 10 MiB, video 50 MiB).
- **Ownership:** uploads namespaced under the session/instance instead of a shared prefix so the
  existing quota + endpoint gating still apply.
- **Serving:** existing `/media/{key}` proxy covers rendering; add `Range` support for video
  playback (R2 supports ranged reads) — needed before the standalone/embed page ships video.
- **Gen safety (later):** prompt-side moderation + per-owner gen spend caps on `image_gen`/`video_gen`.

---

## 2. Inbound chat media — images (build now, Phase 1)

Goal (user's use case): visitor uploads/pastes a **product photo** → agent **sees** it →
returns structured details (title/price/condition) → optionally **automates** (web_search price
compare, browser listing, chat_output).

### 2.1 Upload path (workspace)
- `ChatPanel` gains a media attach control: file picker + **paste** + drag-drop. Upload happens
  **immediately** (background, progress state on the bubble), via a new engine route
  `POST /media/upload` (`apps/engine/src/handlers.ts`) → validates type/size/quota → writes R2 →
  returns `MediaAttachment`. The outbound message then sends `media:[at]`.
- **Paste handling:** clipboard image → data URL → upload path. **Voice recorder** (§6) uses the
  same route with `audio/webm`.

### 2.2 Engine: media on the inbound event
- `chat-inbound.ts` `chatMessageToEvent` + `InboundEvent.message` gain `media?: MediaAttachment[]`.
- `ChatSession.ingest` accepts `{ text, media }` from the WS frame and enqueues them.
- `chat_input` block (and `wait_for_inbound` surface) expose `media` as an output column
  (`{{ step.<id>.media }}`), mirroring how `message`/`payload` already flow.
- History: inbound media persisted with the message (currently `media` is stored on send; make
  sym sym for ingest so late joiners see attachments).

### 2.3 Vision in the model layer (the core engine change)
- **`AiAdapter.generate/generateStream`** gain a normalized `images: MediaRef[]` param, translated
  per provider:
  - Workers AI: `@cf/meta/llama-3.2-11b-vision-instruct` (default vision model) with
    `image:[{type:"url",url}]` / `{type:"base64",data}` content blocks. When no images are present,
    keep the text model (don't pay vision cost).
  - BYOK Claude: `image` content blocks (`source:{type:"base64"...}`); OpenAI: `image_url`;
    Gemini: `inline_data`. Selected by the existing BYOK-vs-Workers fallback.
  - `packages/engine/src/executors/ai.ts` + `apps/engine/src/adapters/ai.ts` — shared image-capable
    model table (`MODEL_VISION` set: llama-3.2-11b-vision, claude-*-sonnet/opus, gpt-4o/4.1, gemini-*);
    `visionModelFor(model)` resolver like `maxOutputTokensFor`.
- **Agent executor** prompt builder: if the turn input (or tool step) carries images, append them
  to the system/user content as image blocks + an instruction to describe/extract what the flow
  pinned (the flow's `prompt` template stays the control).
- **Tool-visible images:** a `TOOL: browser — screenshot` already returns a `/media` URL; make the
  screenshot action **also attach the image data** so the same turn's follow-up prompt can load it.
  (`image_gen`, later, feeds the same path.)

### 2.4 Outbound rendering
- Already renders assistant-sent media as cards; harden per `chat-features-v1.md` §4.3 (icon/name/
  size, image click-to-open, download).

---

## 3. Agent-returned images (from research / browser) ✅ planned seams → build in Phase 1

- **Browser screenshots today** already save to R2 (`saveToStorage`) and return `/media` URLs —
  the agent can include them as `media` on its chat_output message. Extend `browser` with a
  lightweight **`images` quick action** (collect `<img>` srcs) so "show me the product photos"
  degrades to URLs instead of screenshots.
- **web_search results** may carry image URLs → returned as `meta` on results; the agent can
  attach them as external `MediaAttachment`s (not re-hosted).
- **Rule for the executor:** when a tool observation produced media, the outgoing agent message
  may carry `media` — surfaced to `chat_output`/`ChatSession.send` (already supported). This is
  the mechanism for "AI returns an image it found/generated."

---

## 4. `image_gen` block (dedicated; build now, Phase 1)

- **Canvas block `image_gen`** — props: `prompt` (bindable/Dynamic), `model` (default Workers AI
  `@cf/black-forest-labs/flux-1-schnell`; BYOK image providers behind the vision fallback),
  bindable `image` reference (optional; edit/img2img models — FLUX.2, SDXL, gpt-image, Nano
  Banana — take `{{ step.<chat_input>.media[0].url }}`), `saveToStorage: true` (always: write
  image bytes to R2), optional `negativePrompt`.
- **Engine executor** (`packages/engine/src/executors/image-gen.ts`, registered in
  `buildRegistry` as `image_gen`): call the gen provider → receive image bytes → `MediaAdapter.put`
  → return `{ url, key, id, contentType, prompt, model }`. Downstream `chat_output` attaches it.
  **Failure = hard error observation** (like unknown browser actions — no silent no-op).
- **Agent tool**: registered like `browser` so a chat agent can say "generate a banner" and the
  reply carries the image via §3's attach rule. Tool card shows "generating image…" → done with
  thumbnail.
- Inspector: model dropdown (from a shared gen-model catalog), prompt textarea, "this spends
  tokens/cost" notice, moderation note.

---

## 5. `video_gen` block (dedicated; Phase 2 — beta/gated)

- **Canvas block `video_gen`** — props: `prompt`, `durationMs`, `model`, `fps`, `saveToStorage`.
  Video gen is **expensive + slow**, so it's async:
  - Executor submits a job → **immediate step return** with `{ jobId, status:"queued" }` → progress
    events `{type:"gen", id, status:"running", pct}` while the worker polls, then `{type:"gen",
    status:"ok", url}` when the R2 object lands (channel already exists — reuses the ephemeral
    event pipe; ChatPanel/LiveView render a progress card).
  - Model = **BYOK/partner-gated first** (shorten pay-per-use video providers), Workers AI video
    beta as an option; inspector marks it beta + cost warning.
- Agent tool registration deferred until the model availability + cost story is real.

---

## 6. Voice support — two tiers

### Tier 1 — voice notes roundtrip (Phase 2, cheap, no new infra)
- **Record:** `ChatPanel` mic button → `MediaRecorder` → webm/ogg → `POST /media/upload`
  (`kind:"voice"`, `durationMs` persisted).
- **Understand:** engine transcribes inbound voice via Workers AI ASR before the turn —
  `@cf/openai/whisper-large-v3-turbo` (or a lighter whisper model) → transcript text becomes the
  inbound `message`; the flow/agent never sees audio unless configured.
- **Reply as voice (optional):** a `voice_reply`/chat_output option (or `tts` block) → Workers AI
  TTS (e.g. `@cf/microsoft/speecht5-tts`, `@cf/onnx-community/kokoro`, or gated
  `@cf/elevenlabs/*`) → R2 → `kind:"voice"` output; ChatPanel renders an audio player card.
- **Blocker to watch (model dependency):** confirms ASR/TTS model availability at built time — the
  transcript + TTS seams above are designed so swapping a model is a config change.

### Tier 2 — live voice stream / voice call (Phase 3+, beta deps)
- ChatGPT-style **two-way live voice** needs: device → WebRTC → servile side STT stream → agent
  turn → TTS stream → device. Cloudflare has this on the **Workers Realtime** beta (WebRTC to
  Durable Objects) + the Agents SDK media pipeline. Flenq seam: a `voice` Durable Object per call
  running streaming Whisper→agent→TTS, bridged to ChatSession so the call is *also* a chat
  session. Marked beta (as provisional as the Browser Run add-on), built only after Tier 1 ships.
- Out of v1: wake-word, interruption handling, multi-speaker.

---

## 7. Render hardening + the chat page/embed inheritance (complement, not now)

- Chat media renderer handles `image`/`voice`/`video`/`file`/`audio` cards (image click-to-open,
  audio/video player with `Range`, voice with duration). **Video Range serving** is a storage
  requirement (see §1).
- **Standalone Claude-style chat page + embed widget** (`chat-features-v1.md` §3): all of the
  above is carried on the ChatSession message envelope, so the launch config page toggles —
  `media on/off`, `voice on/off`, colors, suggested prompts — configure *the same engines*.
  Guest uploads on the embed need **unauthenticated upload tokens** (signed `/media/upload`
  grant) — a post-deploy item, not built now.

---

## 8. Stop/cancel during generation — LOCKED (Send → Stop swap)

Design recap (decided): **Send→Stop swap**.
- While a turn is running, the send button becomes a **Stop** button (recorder-style).
- CF Workflows can't be interrupted mid-step → **graceful cancel**, reusing the mailbox pattern
  from the handoff work (`docs/browser-live-view-and-stream-v1.md` §3b):
  - `ChatPanel` sends control frame `JSON.stringify({kind:"cancel"})` → `ChatSession` DO stores it
    in a `cancel_requested` flag + broadcasts `{type:"cancel", status:"accepted"}` (button → spinner).
  - Agent executor checks the flag **between ReAct iterations** (and before TTS/long tools);
    ON CANCEL: break the loop, keep the partial streamed text, mark the message
    `stopped_by_user: true`, **never commit to journals as a final answer**, broadcast
    `{type:"cancel", status:"complete"}`.
- If a second message is sent while a turn is running (beyond Send→Stop): show it as
  **queued** and auto-send once the turn completes/stop finishes. (Chosen only as a complement —
  user picked the swap; queue is a follow-on, confirmed during build.)
- True hard-kill is out of v1 (Workflow limitation); the loop-level cancel is the honest ceiling.

---

## 9. Engine touchpoints (when built)

| File | Change |
|---|---|
| `packages/engine/src/types.ts` | `MediaAttachment` type; `message.media: MediaAttachment[]` |
| `packages/engine/src/executors/ai.ts` | `images` param, `MODEL_VISION`, `visionModelFor`, normalize per-provider |
| `packages/engine/src/executors/agent.ts` | media attach rule + cancel-flag check between iterations |
| `packages/engine/src/executors/image-gen.ts` (new) | `image_gen` executor → R2 via MediaAdapter |
| `packages/engine/src/executors/video-gen.ts` (new) | `video_gen` async job + gen events (Phase 2) |
| `packages/engine/src/executors/browser.ts` | `images` quick action; screenshot attaches image data to the turn |
| `packages/engine/src/registry.ts` | register `image_gen`/`video_gen` |
| `apps/engine/src/adapters/ai.ts` | translate `images` to Workers AI / BYOK payloads; vision model fallback |
| `apps/engine/src/adapters/storage.ts` | audio/video allowlist + caps; `kind` in key/meta; `Range` serving |
| `apps/engine/src/handlers.ts` | `POST /media/upload`; `/media/*` Range support |
| `apps/engine/src/durable/chat-session.ts` | typed `media`; `cancel` mailbox; ingest with media |
| `apps/engine/src/durable/chat-inbound.ts` | `media` on the inbound event/message |
| `packages/shared/src/catalog/blocks.ts` | `image_gen`/`video_gen` blocks; browser `images` action; `chat_input.media` output |
| `apps/web/app/components/editor/ChatPanel.tsx` | attach/paste/record UI; Send→Stop swap; queued message; media cards |
| `apps/web` media renderer | image/audio/video/voice/file cards, click-to-open, `Range` player |

---

## 10. Phasing

- **Phase 0 — done:** this spec (+ typed `MediaAttachment`, existing seams confirmed).
- **Phase 1 — workspace (build when user greenlights):**
  §2 inbound image upload + vision-extract (model-dependent) · §2.2 inbound media plumbing ·
  §3 agent-returned images (screenshots already work; `images` quick action) · §4 `image_gen`
  block + agent tool + tool card · §2.4 + §7 render hardening · §8 Send→Stop cancel.
- **Phase 2:** §6 Tier-1 voice notes (record → Whisper → agent → optional TTS reply) · §5 `video_gen`
  (async job + progress). Confirm ASR/TTS/video model availability first.
- **Phase 3 (post-deploy complements):** Claude-style standalone chat + embed widget inherit all
  toggles · guest upload tokens · §6 Tier-2 live voice (Workers Realtime beta) · video `Range`
  streaming for the public page.

## 11. Open decisions (answer before each phase)

- **Vision default cost floor:** auto-route image turns to llama-3.2-11b-vision or let the flow pin
  a vision model per block? (Proposal: default = 11b-vision; block can override via `model`.)
- **`image_gen` tool vs block-only in v1:** expose to agents as a tool immediately, or keep it a
  wired block first? (Proposal: tool immediately — it's how chat agents will hit it.)
- **TTS reply default:** always reply as voice when input was voice, or a per-flow flag?
  (Proposal: per-flow `voiceReply` flag on `chat_output`, default off.)
- **Cancel semantics:** keep partial text + flag, or blank the partial reply? (Proposal: keep +
  flag, per locked §8.)
- **Queued second message:** include in Phase 1 or defer? (Proposal: defer to Phase 2; the swap
  alone is the locked scope.)

## 12. References
- `docs/chat-features-v1.md` — web-chat workspace slice + standalone/embed plan (complement).
- `docs/browser-live-view-and-stream-v1.md` §3b — mailbox pattern reused by `cancel` (§8).
- `docs/architecture.md` §7.11 — agent capability stack (vision block, media, voice).
- `apps/engine/src/adapters/storage.ts` — MediaAdapter/R2 seams this builds on.