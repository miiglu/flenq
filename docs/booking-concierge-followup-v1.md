# Booking Concierge + Follow-up Engine — Build Spec v1

> "Lose nothing" context for the current session's work: the redesigned **Genzid booking
> concierge** flow (Step 1, in-build), the dependency chain to reminders/follow-ups
> (Steps 2–3), and the platform-DB constraints that shape all of it. Companion:
> `docs/connector-telegram-v1.md` (Tier 1), `docs/PROGRESS.md` (status).
> Status legend per PROGRESS.md.

## 1. Verified state today (2026-09-17) — do not regress

- **Buttons render + callback delivery confirmed end-to-end.** Connector redeployed; webhook
  reinstalled with `allowed_updates = [message, edited_message, callback_query]` (verified via
  `getWebhookInfo` on bot token `8819664131:…`, webhook `…/webhooks/c43809be-…`). Taps now
  reach the engine; inbound event shows the full callback shape:
  `{ type:"callback_query", channel:"telegram", message:{text:<data>, sender:"User",
  sender_name:"Concierge AI", session_id:"tg:5999874045"}, payload:{ data, callbackQueryId,
  messageRef:{ chatId, messageId }, userId }, connectionId }`.
- **Remaining flow bug: tap responses are silent.** Deployed flow's tap-switch bound to the
  **agent's generated text** (`{{ step.<ag>.text }}`) instead of the callback signal; it never
  equals `confirm_booking`/`change_time`/`cancel` → falls to `silent` (no edge) →
  `{ match:"silent", cases:2 }`, nothing sent/edited/deleted. Fix = redesign (below).
- **Change-time agent reply is wrong.** Tapping `change_time` produced "Booking confirmed at
  10:00 AM" — the model misreads the machine signal. Fixed by flow-owned tap replies (model
  never interprets callbacks).
- **Binding/output discoverability fixed (both layers).**
  - Web (`apps/web/app/components/editor/property-renderers/bindings.ts`): curated output tree
    is now **channel + listen aware** — `wait_for_inbound` was intentionally uncurated; now
    shaped by `config.listen` + `config.channel` (`callback_query` → `payload.data`,
    `payload.messageRef.{chatId,messageId}`, `payload.callbackQueryId`, `message.*`,
    `connectionId`, …; plus `cron`/`webhook`/`data_change` shapes). Telegram blocks no longer
    show the generic web-chat fields pre-run. Live test outputs still override curated once a
    block runs (`bindings.ts:277`).
  - Engine (`packages/engine/src/executors/chat.ts`): `chatInputExecutor` pinned the channel to
    `web-chat` on bare test runs (`/test-node` has no inbound event, and `telegram_input`/
    `chat_input` share the executor). Now pins from `input.nodeType` → `telegram_input/...` →
    `channel:"telegram"`, else config/default. Engine tests **239/239 green**.
- **Known cosmetic bug, queued:** callback inbound maps `sender_name` = bot's own name
  (`"Concierge AI"`) — connector mapper quirk (`packages/connectors` callback mapping). Fix in
  the redesign pass; corrupts greeting personalization if the prompt uses `sender_name`.

## 2. Step 1 — Redesigned flow: "Genzid Booking Concierge"

Replace `telegram-booking-concierge` template (`apps/web/app/components/editor/templates.ts`)
with the flow below. One flow, one agent.

> **STATUS (2026-09-17): template rewritten + validated.** New 22-node flow is live in
> `apps/web/app/components/editor/templates.ts` (id `telegram-booking-concierge`, name
> "Genzid Booking Concierge"): tap switching bound to `{{ step.n_wait1.payload.data }}`,
> agent skipped on callback turns (branch on `{{ step.n_wait1.type }}` before the agent),
> flow-owned edit/delete replies via `{{ step.n_wait1.payload.messageRef.messageId }}`,
> buttons only on the proposal, `run_code` parses the agent's `OFFER|<name>|<product>|<time>`
> line (scripts read `{{ step.n_ag1.text }}` embedded — run_code embeds step bindings, it does
> not receive upstream outputs as `input`), writes to `genzidlead.leads` insert-on-offer and
> updates on tier/confirm/cancel. `check-templates.mts` PASS (22 edges) + web build green.
> NOT yet deployed/applied/tested live. DB name assumed `genzidlead` (final confirm pending);
> user still needs to create the `leads` table.

```
Lane A — Conversation (channel telegram)
  tg in → wait/listen (channel: telegram, listen: "any" — must accept callback_query)
        → memory (session) → agent (concierge)
                                  │
          ┌───────────────────────┤ switch on {{step.<wait>.type}}
          │ type = message        │ type = callback_query ──→ Lane B
          ▼                       ▼
   [switch on agent text]   [switch on {{step.<wait>.payload.data}}]
     ├─ contains "OFFER|"        ├─ "confirm_booking"
     │   → run_code parse        │   → telegram_out: EDIT {{payload.messageRef.messageId}}
     │   → telegram_out: recap + │     text → "✓ Booked …" receipt, keyboard [] (strip)
     │     keyboard [Confirm]    │   → data_store: insert leads row status=confirmed
     │     [Change time]         ├─ "change_time"
     │     [Price & plans]       │   → telegram_out: EDIT msg → "Sure — what time works?"
     │     [Cancel]              │     keyboard [], no row write; user replies → Lane A
     └─ else (CONTINUE / gather) ├─ "cancel"
         → telegram_out: plain    │   → telegram_out: DELETE {{payload.messageRef.messageId}}
           reply, NO keyboard     │   → data_store: leads row status=cancelled
                                  ├─ "price_plans"
                                  │   → telegram_out: EDIT msg → static tier list
                                  │     keyboard [Starter][Growth][Enterprise]
                                  │   → tier tap → row.budget_tier → re-offer Confirm
                                  └─ default → silent (no edge) — must not be reachable
```

### Hard rules (the "no lost context" invariants)
1. **Tap-switch binds to `{{step.<wait>.payload.data}}` (or `.message.text` — same value), never
   the agent's text.** That was the `silent` bug.
2. **Tap replies are flow-owned** — Confirm edits+strips, Change re-asks, Cancel deletes, via
   `payload.messageRef.messageId`. The model only writes text on the `message` lane.
3. **Buttons ONLY on the OFFER reply.** `CONTINUE`/gathering replies ship keyboard-free.
4. After Confirm, user's next message must still flow through Lane A (agent) so it can answer
   "what time", "change product", etc. — the flow re-parks at `wait_for_inbound` after every
   send.

### Agent prompt contract (anti-hallucination)
- Persona: passionate Genzid Technologies sales concierge — acquire leads, convince them to
  book a **live demo / sales meeting**, answer company/product questions.
- **Product list (static, from prompt facts, never invented):** Automation Agent, AI Customer
  Support Copilot, Sales & Lead CRM, Analytics & Reporting Suite, Enterprise API Integration
  Platform. Guardrail: quote only these, never invent features/pricing.
- Collect one-at-a-time: **name → product of interest → preferred meeting time** (confirms each
  before moving on).
- Reply contract (parsed deterministically by run_code):
  - still gathering → line ends `CONTINUE|`
  - all three known → line contains `OFFER|<name>|<product>|<time>`
- Propose ONE specific slot when making the offer (no calendar backend yet — acceptable v1).

### Leads table (platform DB — see §4 constraints)
Database `genzidlead` (or `bookingdb` — PICK ONE, do not rename). Table `leads`, platform
columns:
```
chat_id        text  required        # "tg:5999874045"
customer_name  text  required
service        text
meeting_time   text
status         text  required        # contacted | offered | confirmed | cancelled | no_booking
budget_tier    text                  # Starter | Growth | Enterprise
last_contact_at datetime
```
Flow writes JSON rows (`id` is auto). `status: contacted/offered` must be written on every
contact (follow-ups depend on it). Data-store block config:
`connection: genzidlead` (or `bookingdb`), `table: leads`, `values` bound from run_code/flow.

### Open decisions (need user pick before build)
1. **Proposal variant** — rec **(c)**: Confirm/Change/Cancel **+ [Price & plans]** button on the
   offer (price-curious leads get tiers; others one-tap book). (a) no price path; (b) + meeting
   depth step after Confirm.
2. **Lead row timing** — rec **(b): log every contact** (new → insert `last_contact_at`,
   OFFER → `status=offered`, Confirm → `confirmed`, Cancel → `no_booking`). (a) insert only on
   Confirm.
3. **Row writer** — rec **(b): deterministic `run_code` parse + `data_store`** on the OFFER edge
   (no model in the write path). (a) agent callable `save_lead(...)` sub-flow (model-invoked).

## 3. Step 2 — `Send to chat` capability (prerequisite for reminders/follow-ups)

**Why it's mandatory:** proactive pushes are triggered by `cron`, and a cron event carries **no
live chat session** — the current outbound targets `sessionId` from the inbound event
(`apps/engine/src/adapters/chat.ts`), so scheduled sends are silent no-ops today.

**Decided shape (smallest first):** add **explicit chat target** to the existing outbound
`send()` (bindable `chatId`/`sessionId` param) before any new block. Build a standalone
**`Send to chat` block** only if push use-cases multiply (digests/alerts/abandonment). Either
way the underlying capability is the same and unblocks Step 3.

## 4. Step 3 — Reminder + Follow-up agent (after Step 1 + Step 2)

- **Follow-up agent** (separate agent/flow): only trigger = `trigger_scheduler` (cron) →
  `wait_for_inbound` (listen `cron`) → `data_store` select on `leads` →
  **Function (sub-flow)** `run_followups` → `Send to chat` per row + **memory write** into the
  user's session (so the concierge is aware if the lead replies).
- Sweep queries (same sub-flow, different where):
  - reminder → `status=confirmed` AND meeting within next window
  - follow-up → `status in (contacted,offered,no_booking)` AND `last_contact_at` stale > N days
- **Memory-write requirement:** the reminder send alone does NOT make the agent aware; the
  sub-flow must append a system line to the user's conversation memory (same `sessionKey`), else
  replies look context-free on the next turn.
- **Human handover (later, separate build, verified NOT in code):** `approval` event type exists
  (`message.ts:45`, routed via `apps/engine/src/inbound.ts`) but there is **no live chat
  takeover mode** (no app-side reply UI, no per-channel push). Design: mark chat handed-over →
  human replies via app → injected as inbound → flow sends on Telegram. Dependencies shared
  with Step 2 (explicit-target outbound).

## 5. Platform-DB realities (drive the console/editor ask)

- Platform database = **JSON record store**, not classic SQL:
  - "Create table" stores columns as **metadata** only (`data_tables.columns_json`,
    `apps/engine/src/adapters/platform-store.ts:359`).
  - Rows are JSON blobs (`data_records.record_json`) + **auto `id`**; **no real DDL PRIMARY
    KEY / NOT NULL / constraints**, no cross-table FKs.
  - Table editor API supports only: `name + type` (`text|number|boolean|datetime|json`,
    `apps/api/src/modules/database/database.validator.ts`) + `required` (advisory, not enforced
    at write time).
  - **Raw SQL against platform DBs is rejected by design** (`Raw SQL is not supported in
    platform mode`, `apps/engine/src/adapters/data.ts`). Raw SQL exists only on BYOD
    (postgres/mysql) connections.
- **Requested features (builds, not started):**
  1. **SQL console** in the Database section — add a scoped query endpoint on the data-store DO
     (safe `sql.exec`, read+write, quota-aware) + UI. Unblocks "stop adding manually".
  2. **Table/row editor upgrade** — real typed columns (PK, NOT NULL/unique enforcement at
     write time), or accept required-as-advisory and validate in flows. DECIDE scope before
     building (see §1/§4 needs).

## 6. Deploy + build invariants (from this session)

- Deploy order: `@flenq/shared` → `@flenq/connectors` → `@flenq/engine` → `apps/api` →
  `apps/connectors/telegram` → `apps/web`; **reinstall webhook after any connector deploy**
  (allowed_updates grows per tier — never `*`).
- Web build: `pnpm --filter web run build`. `apps/web` full typecheck blocked by Node
  v22.18.0 (react-router needs ≥22.22) — known, pre-existing.
- Engine tests: `pnpm --filter @flenq/engine run test` (239 passing).
- Staging live env: engine/api/connector staging D1s; concierge agent
  `67d46f82-55cb-4389-a27a-368958dc5f7b`, chat `tg:5999874045`, connection
  `c43809be-6bf4-48a9-8709-d4352d8573a6` (callback_query active).