export type Template = {
  id: string;
  name: string;
  business: string;
  description: string;
  nodes: Array<{ id: string; type: string; position: { x: number; y: number }; data: { label: string; config: Record<string, unknown> } }>;
  edges: Array<{ id: string; source: string; target: string; sourceHandle?: string; targetHandle?: string }>;
};

export const TEMPLATES: Template[] = [
  {
    id: "telegram-support",
    name: "Telegram Support Bot",
    business: "Telegram",
    description: "Telegram On → AI agent with chat memory → Telegram Out. Stays listening (Wait / Listen) so every follow-up DM keeps the same conversation.",
    nodes: [
      { id: "n_tg1", type: "telegram_input", position: { x: 0, y: 120 }, data: { label: "Telegram On", config: {} } },
      { id: "n_mem1", type: "memory", position: { x: 0, y: 0 }, data: { label: "This chat", config: { sessionKey: "session", maxTurns: 20, query: "", remember: "" } } },
      { id: "n_ag1", type: "agent", position: { x: 320, y: 80 }, data: { label: "Support Agent", config: { provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", systemPrompt: "You are the friendly support assistant for Flenq. Answer the customer's question clearly and briefly. If you don't know the answer, say so and offer to escalate to a human.", prompt: "{{ step.n_tg1.message }}", tools: [], maxSteps: 3, memoryKey: "session", retryCount: 1 } } },
      { id: "n_out1", type: "telegram_output", position: { x: 640, y: 80 }, data: { label: "Telegram Out", config: { text: "{{ step.n_ag1.text }}" } } },
      { id: "n_wait1", type: "wait_for_inbound", position: { x: 960, y: 80 }, data: { label: "Wait / Listen", config: {} } },
    ],
    edges: [
      { id: "e1", source: "n_tg1", target: "n_ag1" },
      { id: "e2", source: "n_mem1", target: "n_ag1", targetHandle: "memory" },
      { id: "e3", source: "n_ag1", target: "n_out1" },
      { id: "e4", source: "n_out1", target: "n_wait1" },
      { id: "e5", source: "n_wait1", target: "n_ag1" },
    ],
  },
  {
    id: "telegram-concierge",
    name: "Telegram Knowledge Concierge",
    business: "Telegram",
    description: "Telegram On → agent with data/API/web tools → Telegram Out. Stays listening so a multi-step conversation works across messages.",
    nodes: [
      { id: "n_tg1", type: "telegram_input", position: { x: 0, y: 120 }, data: { label: "Telegram On", config: {} } },
      { id: "n_mem1", type: "memory", position: { x: 0, y: 0 }, data: { label: "This chat", config: { sessionKey: "session", maxTurns: 30, query: "", remember: "" } } },
      { id: "n_ag1", type: "agent", position: { x: 320, y: 80 }, data: { label: "Concierge Agent", config: { provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", systemPrompt: "You are a concierge. Use the data tool to look up stored records (orders, customers, inventory) when the user asks about their data, http_request for live APIs, and web_search for fresh facts. Answer on Telegram in short, friendly messages.", prompt: "{{ step.n_tg1.message }}", tools: ["data_store", "http_request", "web_search"], maxSteps: 6, memoryKey: "session", retryCount: 1 } } },
      { id: "n_out1", type: "telegram_output", position: { x: 640, y: 80 }, data: { label: "Telegram Out", config: { text: "{{ step.n_ag1.text }}" } } },
      { id: "n_wait1", type: "wait_for_inbound", position: { x: 960, y: 80 }, data: { label: "Wait / Listen", config: {} } },
    ],
    edges: [
      { id: "e1", source: "n_tg1", target: "n_ag1" },
      { id: "e2", source: "n_mem1", target: "n_ag1", targetHandle: "memory" },
      { id: "e3", source: "n_ag1", target: "n_out1" },
      { id: "e4", source: "n_out1", target: "n_wait1" },
      { id: "e5", source: "n_wait1", target: "n_ag1" },
    ],
  },
  {
    id: "telegram-classic",
    name: "Telegram Assistant (Classic Blocks)",
    business: "Telegram",
    description: "Standard Chat Input/Output blocks pinned to the telegram channel — the non-standalone path, same runtime, stays listening.",
    nodes: [
      { id: "n_ci1", type: "chat_input", position: { x: 0, y: 100 }, data: { label: "Telegram On", config: { channel: "telegram" } } },
      { id: "n_ag1", type: "agent", position: { x: 320, y: 80 }, data: { label: "Assistant", config: { provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", systemPrompt: "You are a concise, helpful assistant. Reply in short messages suitable for Telegram.", prompt: "{{ step.n_ci1.message }}", tools: [], maxSteps: 3, memoryKey: "off", retryCount: 1 } } },
      { id: "n_co1", type: "chat_output", position: { x: 640, y: 80 }, data: { label: "Telegram Out", config: { channel: "telegram", stream: true, text: "{{ step.n_ag1.text }}" } } },
      { id: "n_wait1", type: "wait_for_inbound", position: { x: 960, y: 80 }, data: { label: "Wait / Listen", config: {} } },
    ],
    edges: [
      { id: "e1", source: "n_ci1", target: "n_ag1" },
      { id: "e2", source: "n_ag1", target: "n_co1" },
      { id: "e3", source: "n_co1", target: "n_wait1" },
      { id: "e4", source: "n_wait1", target: "n_ag1" },
    ],
  },
  {
    id: "telegram-booking-concierge",
    name: "Genzid Booking Concierge",
    business: "Telegram",
    description:
      "Genzid booking concierge. Text turns: the agent runs a warm, one-question-at-a-time conversation (chat memory), and when name + product + time are agreed it closes with its pitch plus a machine-only BOOKING:{...} JSON line that a script parses into the visible proposal — the agent keeps its voice, the flow owns the buttons, deterministic no-model write path. Buttons appear only on the proposal: Confirm / Change time / Cancel and a pre-confirm 'Price & plans' tier picker. Callback taps route on payload.data (never on text), the agent is skipped entirely, and the tapped message is edited (or deleted) via payload.messageRef with its buttons stripped. Every milestone is logged to the 'genzidlead' leads table (insert on offer, update on tier/confirm/cancel).",
    nodes: [
      { id: "n_tg1", type: "telegram_input", position: { x: 0, y: 300 }, data: { label: "Telegram On", config: {} } },
      { id: "n_wait1", type: "wait_for_inbound", position: { x: 240, y: 300 }, data: { label: "Current turn", config: { listen: "any" } } },
      { id: "n_mem1", type: "memory", position: { x: 240, y: 40 }, data: { label: "Booking memory", config: { sessionKey: "session", maxTurns: 20, query: "", remember: "" } } },
      {
        id: "n_kind",
        type: "switch",
        position: { x: 480, y: 300 },
        data: {
          label: "Tap or text?",
          config: {
            cases: {
              default: "silent",
              cases: [
                { name: "message", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_kind_msg", leftValue: "{{ step.n_wait1.type }}", operator: { type: "string", operation: "equals" }, rightValue: "message" }] } },
                { name: "callback_query", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_kind_cb", leftValue: "{{ step.n_wait1.type }}", operator: { type: "string", operation: "equals" }, rightValue: "callback_query" }] } },
              ],
            },
          },
        },
      },
      {
        id: "n_ag1",
        type: "agent",
        position: { x: 760, y: 220 },
        data: {
          label: "Genzid Concierge",
          config: {
            provider: "workers-ai",
            model: "@cf/meta/llama-3.2-3b-instruct",
            systemPrompt:
              "You are the sales concierge for Genzid Technologies — warm, persuasive and human. You run one conversation per chat, using the chat history as your source of truth. Drive a natural back-and-forth: greet the customer, then ask ONE question at a time — their name, the Genzid product they want a demo of, and a preferred meeting time. Answer their questions about products and pricing naturally, and keep them engaged.\n\nGenzid products (never offer anything outside this list): Automation Agent, AI Customer Support Copilot, Sales & Lead CRM, Analytics & Reporting Suite, Enterprise API Integration Platform. You have no calendar backend, so propose ONE specific near-future slot when you close.\n\nWhen all three (name, product, time) are agreed, reply with a short friendly closing pitch, and as the VERY LAST LINE of your message add a single machine-only JSON line exactly like:\nBOOKING:{\"name\":\"John\",\"product\":\"AI Customer Support Copilot\",\"time\":\"tomorrow at 2 PM\"}\nThat line is consumed by the system and hidden from the customer — never show it, never mention buttons, codes, markers, or that you are an AI. Emit the BOOKING line once per booking; if an offer was already made for the current slot, reply normally without repeating it. If history shows a confirmed booking, tell the customer it is set and offer to change the time or cancel.",
            prompt: "{{ step.n_wait1.message.text }}",
            tools: [],
            maxSteps: 3,
            memoryKey: "session",
            retryCount: 1,
          },
        },
      },
      {
        id: "n_offer",
        type: "switch",
        position: { x: 1000, y: 220 },
        data: {
          label: "Offer ready?",
          config: {
            cases: {
              default: "default",
              cases: [
                { name: "offer", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_offer", leftValue: "{{ step.n_ag1.text }}", operator: { type: "string", operation: "contains" }, rightValue: "BOOKING:" }] } },
              ],
            },
          },
        },
      },
      { id: "n_reply", type: "telegram_output", position: { x: 1280, y: 140 }, data: { label: "Reply", config: { text: "{{ step.n_ag1.text }}", action: "typing", keyboard: { inline: true, rows: [] } } } },
      {
        id: "n_parse",
        type: "run_code",
        position: { x: 1260, y: 220 },
        data: {
          label: "Parse offer line",
          config: {
            code: "const lines = String({{ step.n_ag1.text }} ?? '').split('\\n');\nconst idx = lines.findIndex((l) => l.trim().startsWith('BOOKING:'));\nlet book = {};\ntry { book = JSON.parse(lines[idx].trim().replace(/^BOOKING:/, '')) || {}; } catch { book = {}; }\nconst pitch = lines.filter((_, i) => i !== idx).map((s) => s.trim()).filter(Boolean).join('\\n');\nconst name = String(book.name ?? '').trim();\nconst product = String(book.product ?? '').trim();\nconst time = String(book.time ?? '').trim();\nreturn {\n  name,\n  product,\n  time,\n  hasOffer: !!(name && product && time),\n  pitch,\n  message: pitch || ((name ? name + ', ' : '') + \"let's lock it in.\\n\\n📦 Product: \" + (product || 'TBD') + '\\n🗓 Meeting: ' + (time || 'TBD')),\n  ts: (globals && globals.ts) || null\n};",
            timeoutMs: 5000,
            retryCount: 1,
          },
        },
      },
      {
        id: "n_prop",
        type: "telegram_output",
        position: { x: 1260, y: 360 },
        data: {
          label: "Proposal + buttons",
          config: {
            text: "{{ step.n_parse.message }}",
            action: "typing",
            keyboard: {
              inline: true,
              rows: [[{ text: "✅ Confirm booking", callback_data: "confirm_booking" }], [{ text: "🕐 Change time", callback_data: "change_time" }], [{ text: "💰 Price & plans", callback_data: "price_plans" }], [{ text: "❌ Cancel", callback_data: "cancel" }]],
            },
          },
        },
      },
      {
        id: "n_log_offer",
        type: "data_store",
        position: { x: 1260, y: 480 },
        data: {
          label: "Log offered",
          config: {
            operation: "insert",
            connection: "genzidlead",
            table: "leads",
            values: {
              chat_id: "{{ step.n_wait1.message.session_id }}",
              customer_name: "{{ step.n_parse.name }}",
              service: "{{ step.n_parse.product }}",
              meeting_time: "{{ step.n_parse.time }}",
              status: "offered",
              budget_tier: "",
              last_contact_at: "{{ step.n_parse.ts }}",
            },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_tap",
        type: "switch",
        position: { x: 480, y: 620 },
        data: {
          label: "Which button?",
          config: {
            cases: {
              default: "silent",
              cases: [
                { name: "confirm_booking", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_confirm", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "confirm_booking" }] } },
                { name: "change_time", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_change", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "change_time" }] } },
                { name: "cancel", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_cancel", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "cancel" }] } },
                { name: "price_plans", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_price", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "price_plans" }] } },
                { name: "tier_starter", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_st", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "tier_starter" }] } },
                { name: "tier_growth", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_g", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "tier_growth" }] } },
                { name: "tier_enterprise", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_e", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "tier_enterprise" }] } },
              ],
            },
          },
        },
      },
      {
        id: "n_conf_out",
        type: "telegram_output",
        position: { x: 760, y: 500 },
        data: {
          label: "Confirm edit",
          config: {
            text: "✅ Confirmed!\n\nYour demo is booked with a Genzid specialist, who will message you here to prepare.\n\nReply here anytime to change or cancel.",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: { inline: true, rows: [] },
          },
        },
      },
      {
        id: "n_log_conf",
        type: "data_store",
        position: { x: 1000, y: 500 },
        data: {
          label: "Log confirmed",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: { status: "confirmed", last_contact_at: "{{ globals.ts }}" },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_chg_out",
        type: "telegram_output",
        position: { x: 760, y: 640 },
        data: {
          label: "Change edit",
          config: {
            text: "Sure — tell me the time that suits you best (e.g. \"2 PM Thursday\") and I'll re-propose your demo.",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: { inline: true, rows: [] },
          },
        },
      },
      {
        id: "n_cxl_out",
        type: "telegram_output",
        position: { x: 760, y: 780 },
        data: {
          label: "Cancel delete",
          config: {
            text: "",
            deleteMessage: true,
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
          },
        },
      },
      {
        id: "n_log_cxl",
        type: "data_store",
        position: { x: 1000, y: 780 },
        data: {
          label: "Log cancelled",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: { status: "no_booking", last_contact_at: "{{ globals.ts }}" },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_price_out",
        type: "telegram_output",
        position: { x: 760, y: 920 },
        data: {
          label: "Price & plans",
          config: {
            text: "💰 Genzid pricing & plans\n\n🟢 Starter — Automation Agent for a single workflow\n🟡 Growth — AI Customer Support Copilot + Sales & Lead CRM\n🔵 Enterprise — Analytics & Reporting Suite + API Integration Platform\n\nPick a tier to lock it in:",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: {
              inline: true,
              rows: [[{ text: "🟢 Starter", callback_data: "tier_starter" }], [{ text: "🟡 Growth", callback_data: "tier_growth" }], [{ text: "🔵 Enterprise", callback_data: "tier_enterprise" }]],
            },
          },
        },
      },
      {
        id: "n_tier_st_out",
        type: "telegram_output",
        position: { x: 760, y: 1060 },
        data: {
          label: "Starter selected",
          config: {
            text: "Starter selected — Automation Agent for your first workflow.\n\nReady to book your demo?",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: {
              inline: true,
              rows: [[{ text: "✅ Confirm booking", callback_data: "confirm_booking" }], [{ text: "🕐 Change time", callback_data: "change_time" }], [{ text: "❌ Cancel", callback_data: "cancel" }]],
            },
          },
        },
      },
      {
        id: "n_tier_st_log",
        type: "data_store",
        position: { x: 1000, y: 1060 },
        data: {
          label: "Log budget Starter",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: { budget_tier: "Starter" },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_tier_g_out",
        type: "telegram_output",
        position: { x: 760, y: 1180 },
        data: {
          label: "Growth selected",
          config: {
            text: "Growth selected — AI Customer Support Copilot + Sales & Lead CRM.\n\nReady to book your demo?",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: {
              inline: true,
              rows: [[{ text: "✅ Confirm booking", callback_data: "confirm_booking" }], [{ text: "🕐 Change time", callback_data: "change_time" }], [{ text: "❌ Cancel", callback_data: "cancel" }]],
            },
          },
        },
      },
      {
        id: "n_tier_g_log",
        type: "data_store",
        position: { x: 1000, y: 1180 },
        data: {
          label: "Log budget Growth",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: { budget_tier: "Growth" },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_tier_e_out",
        type: "telegram_output",
        position: { x: 760, y: 1300 },
        data: {
          label: "Enterprise selected",
          config: {
            text: "Enterprise selected — Analytics & Reporting Suite + API Integration Platform.\n\nReady to book your demo?",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: {
              inline: true,
              rows: [[{ text: "✅ Confirm booking", callback_data: "confirm_booking" }], [{ text: "🕐 Change time", callback_data: "change_time" }], [{ text: "❌ Cancel", callback_data: "cancel" }]],
            },
          },
        },
      },
      {
        id: "n_tier_e_log",
        type: "data_store",
        position: { x: 1000, y: 1300 },
        data: {
          label: "Log budget Enterprise",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: { budget_tier: "Enterprise" },
            retryCount: 1,
          },
        },
      },
    ],
    edges: [
      { id: "g1", source: "n_tg1", target: "n_wait1" },
      { id: "g2", source: "n_wait1", target: "n_kind" },
      { id: "g3", source: "n_mem1", target: "n_ag1", targetHandle: "memory" },
      { id: "g4", source: "n_kind", sourceHandle: "message", target: "n_ag1" },
      { id: "g5", source: "n_ag1", target: "n_offer" },
      { id: "g6", source: "n_offer", sourceHandle: "default", target: "n_reply" },
      { id: "g7", source: "n_offer", sourceHandle: "offer", target: "n_parse" },
      { id: "g8", source: "n_parse", target: "n_prop" },
      { id: "g9", source: "n_prop", target: "n_log_offer" },
      { id: "g10", source: "n_kind", sourceHandle: "callback_query", target: "n_tap" },
      { id: "g11", source: "n_tap", sourceHandle: "confirm_booking", target: "n_conf_out" },
      { id: "g12", source: "n_conf_out", target: "n_log_conf" },
      { id: "g13", source: "n_tap", sourceHandle: "change_time", target: "n_chg_out" },
      { id: "g14", source: "n_tap", sourceHandle: "cancel", target: "n_cxl_out" },
      { id: "g15", source: "n_cxl_out", target: "n_log_cxl" },
      { id: "g16", source: "n_tap", sourceHandle: "price_plans", target: "n_price_out" },
      { id: "g17", source: "n_tap", sourceHandle: "tier_starter", target: "n_tier_st_out" },
      { id: "g18", source: "n_tier_st_out", target: "n_tier_st_log" },
      { id: "g19", source: "n_tap", sourceHandle: "tier_growth", target: "n_tier_g_out" },
      { id: "g20", source: "n_tier_g_out", target: "n_tier_g_log" },
      { id: "g21", source: "n_tap", sourceHandle: "tier_enterprise", target: "n_tier_e_out" },
      { id: "g22", source: "n_tier_e_out", target: "n_tier_e_log" },
    ],
  },
  {
    id: "telegram-booking-concierge-v2",
    name: "Genzid Booking Concierge v2 — Change Time fix",
    business: "Telegram",
    description:
      "Same concierge as v1, but the Change-time loop is rewritten so a time change never spawns a second proposal card and never INSERTs a duplicate lead row. Tap 'Change time' → the tapped card is EDITED to ask for the new time and the lead row is flagged via data_store UPDATE (pending_action=\"changing_time\", pending_msg=<message id>). The next text turn re-reads the lead (data_store SELECT), routes on the flag (switch), runs the SAME agent (its system prompt now embeds the stored name/product and instructs a single machine-only BOOKING line in change mode), then a custom-script validator parses the reply; IF valid it re-proposes by EDITING the flagged message (editMessageId) and UPDATES meeting_time on the lead row and clears the flag — no duplicate message, no duplicate row. IF the reply has no parseable time, the flagged card is edited with a retry message and the flag stays set so the next reply re-enters change mode. The memory node is no longer an entry point, so the agent no longer produces stray replies on callback taps. Confirm / Cancel change the SAME lead row; price & tiers are unchanged.",
    nodes: [
      { id: "n_tg1", type: "telegram_input", position: { x: 0, y: 300 }, data: { label: "Telegram On", config: {} } },
      { id: "n_wait1", type: "wait_for_inbound", position: { x: 240, y: 300 }, data: { label: "Current turn", config: { listen: "any" } } },
      { id: "n_mem1", type: "memory", position: { x: 960, y: 300 }, data: { label: "Booking memory", config: { sessionKey: "session", maxTurns: 20, query: "", remember: "" } } },
      {
        id: "n_kind",
        type: "switch",
        position: { x: 480, y: 300 },
        data: {
          label: "Tap or text?",
          config: {
            cases: {
              default: "silent",
              cases: [
                { name: "change_time_text", condition: { combinator: "or", options: { caseSensitive: false, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_chg_txt1", leftValue: "{{ step.n_wait1.message.text }}", operator: { type: "string", operation: "contains" }, rightValue: "change time" }, { id: "c_chg_txt2", leftValue: "{{ step.n_wait1.message.text }}", operator: { type: "string", operation: "contains" }, rightValue: "reschedule" }] } },
                { name: "message", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_kind_msg", leftValue: "{{ step.n_wait1.type }}", operator: { type: "string", operation: "equals" }, rightValue: "message" }] } },
                { name: "callback_query", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_kind_cb", leftValue: "{{ step.n_wait1.type }}", operator: { type: "string", operation: "equals" }, rightValue: "callback_query" }] } },
              ],
            },
          },
        },
      },
      {
        id: "n_state",
        type: "data_store",
        position: { x: 720, y: 300 },
        data: {
          label: "Look up lead",
          config: {
            operation: "select",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            limit: 1,
            retryCount: 1,
          },
        },
      },
      {
        id: "n_ag1",
        type: "agent",
        position: { x: 1200, y: 300 },
        data: {
          label: "Genzid Concierge",
          config: {
            provider: "workers-ai",
            model: "@cf/meta/llama-3.2-3b-instruct",
            systemPrompt:
              "You are the sales concierge for Genzid Technologies — warm, persuasive and human. You run one conversation per chat, using the chat history as your source of truth. Drive a natural back-and-forth: greet the customer, then ask ONE question at a time — their name, the Genzid product they want a demo of, and a preferred meeting time. Answer their questions about products and pricing naturally, and keep them engaged.\n\nGenzid products (never offer anything outside this list): Automation Agent, AI Customer Support Copilot, Sales & Lead CRM, Analytics & Reporting Suite, Enterprise API Integration Platform. You have no calendar backend, so propose ONE specific near-future slot when you close.\n\nNEVER output or echo raw field names like customer_name, service, meeting_time, or pending_action. Use the information naturally in conversation.\n\nWhen all three (name, product, time) are agreed, reply with a short friendly closing pitch, and as the VERY LAST LINE of your message add a single machine-only JSON line exactly like:\nBOOKING:{\"name\":\"John\",\"product\":\"AI Customer Support Copilot\",\"time\":\"tomorrow at 2 PM\"}\nThat line is consumed by the system and hidden from the customer — never show it, never mention buttons, codes, markers, or that you are an AI. Emit the BOOKING line once per booking; if an offer was already made for the current slot, reply normally without repeating it. If history shows a confirmed booking, tell the customer it is set and offer to change the time or cancel.\n\nSPECIAL CHANGE-TIME MODE: if pending_action equals \"changing_time\", the customer is giving you a NEW preferred time in THIS message. You ALREADY know their name ({{ step.n_state.rows[0].customer_name }}) and product ({{ step.n_state.rows[0].service }}) from the lead record — do NOT ask for them again, do NOT ask any questions, do NOT add any prose. Reply with ONLY a single machine-only JSON line, using the SAME name and product from the lead record and only the new time:\nBOOKING:{\"name\":\"<name from lead record>\",\"product\":\"<product from lead record>\",\"time\":\"<the new time the customer just gave>\"}",
            prompt: "{{ step.n_wait1.message.text }}",
            tools: [],
            maxSteps: 3,
            memoryKey: "session",
            retryCount: 1,
          },
        },
      },
      {
        id: "n_pend",
        type: "switch",
        position: { x: 1440, y: 300 },
        data: {
          label: "Changing time?",
          config: {
            cases: {
              default: "default",
              cases: [
                { name: "changing_time", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_pend", leftValue: "{{ step.n_state.rows[0].pending_action }}", operator: { type: "string", operation: "equals" }, rightValue: "changing_time" }] } },
              ],
            },
          },
        },
      },
      {
        id: "n_offer",
        type: "switch",
        position: { x: 1680, y: 460 },
        data: {
          label: "Offer ready?",
          config: {
            cases: {
              default: "default",
              cases: [
                { name: "offer", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_offer", leftValue: "{{ step.n_ag1.text }}", operator: { type: "string", operation: "contains" }, rightValue: "BOOKING:" }] } },
              ],
            },
          },
        },
      },
      { id: "n_reply", type: "telegram_output", position: { x: 1920, y: 380 }, data: { label: "Reply", config: { text: "{{ step.n_ag1.text }}", action: "typing", keyboard: { inline: true, rows: [] } } } },
      {
        id: "n_parse",
        type: "run_code",
        position: { x: 1920, y: 460 },
        data: {
          label: "Parse offer line",
          config: {
            code: "const lines = String({{ step.n_ag1.text }} ?? '').split('\\n');\nconst idx = lines.findIndex((l) => l.trim().startsWith('BOOKING:'));\nlet book = {};\ntry { book = JSON.parse(lines[idx].trim().replace(/^BOOKING:/, '')) || {}; } catch { book = {}; }\nconst pitch = lines.filter((_, i) => i !== idx).map((s) => s.trim()).filter(Boolean).join('\\n');\nconst name = String(book.name ?? '').trim();\nconst product = String(book.product ?? '').trim();\nconst time = String(book.time ?? '').trim();\nconst vagueTime = /^(this week|next week|anytime|asap|flexible|soon|tbd|whenever|morning|afternoon|evening|some\\s*time|a\\s*few\\s*days|later)$/i;\nreturn {\n  name,\n  product,\n  time,\n  hasOffer: !!(name && product && time && !vagueTime.test(time)),\n  pitch,\n  message: pitch || ((name ? name + ', ' : '') + \"let's lock it in.\\n\\n📦 Product: \" + (product || 'TBD') + '\\n🗓 Meeting: ' + (time || 'TBD')),\n  ts: (globals && globals.ts) || null\n};",
            timeoutMs: 5000,
            retryCount: 1,
          },
        },
      },
      {
        id: "n_prop",
        type: "telegram_output",
        position: { x: 2160, y: 460 },
        data: {
          label: "Proposal + buttons",
          config: {
            text: "{{ step.n_parse.message }}",
            action: "typing",
            keyboard: {
              inline: true,
              rows: [[{ text: "✅ Confirm booking", callback_data: "confirm_booking" }], [{ text: "🕐 Change time", callback_data: "change_time" }], [{ text: "💰 Price & plans", callback_data: "price_plans" }], [{ text: "❌ Cancel", callback_data: "cancel" }]],
            },
          },
        },
      },
      {
        id: "n_log_offer",
        type: "data_store",
        position: { x: 2400, y: 460 },
        data: {
          label: "Log offered",
          config: {
            operation: "insert",
            connection: "genzidlead",
            table: "leads",
            values: {
              chat_id: "{{ step.n_wait1.message.session_id }}",
              customer_name: "{{ step.n_parse.name }}",
              service: "{{ step.n_parse.product }}",
              meeting_time: "{{ step.n_parse.time }}",
              status: "offered",
              budget_tier: "",
              last_contact_at: "{{ step.n_parse.ts }}",
            },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_upsert_sw",
        type: "switch",
        position: { x: 2520, y: 460 },
        data: {
          label: "Lead exists?",
          config: {
            cases: {
              default: "insert",
              cases: [
                { name: "update", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_upsert", leftValue: "{{ step.n_state.rows.length }}", operator: { type: "number", operation: "gt" }, rightValue: 0 }] } },
              ],
            },
          },
        },
      },
      {
        id: "n_log_offer_up",
        type: "data_store",
        position: { x: 2760, y: 360 },
        data: {
          label: "Update offered",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: {
              customer_name: "{{ step.n_parse.name }}",
              service: "{{ step.n_parse.product }}",
              meeting_time: "{{ step.n_parse.time }}",
              status: "offered",
              last_contact_at: "{{ step.n_parse.ts }}",
            },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_tap",
        type: "switch",
        position: { x: 480, y: 620 },
        data: {
          label: "Which button?",
          config: {
            cases: {
              default: "silent",
              cases: [
                { name: "confirm_booking", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_confirm", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "confirm_booking" }] } },
                { name: "change_time", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_change", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "change_time" }] } },
                { name: "cancel", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_cancel", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "cancel" }] } },
                { name: "price_plans", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_price", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "price_plans" }] } },
                { name: "tier_starter", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_st", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "tier_starter" }] } },
                { name: "tier_growth", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_g", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "tier_growth" }] } },
                { name: "tier_enterprise", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_e", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "tier_enterprise" }] } },
              ],
            },
          },
        },
      },
      {
        id: "n_conf_out",
        type: "telegram_output",
        position: { x: 760, y: 500 },
        data: {
          label: "Confirm edit",
          config: {
            text: "✅ Confirmed!\n\nYour demo is booked with a Genzid specialist, who will message you here to prepare.\n\nReply here anytime to change or cancel.",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: { inline: true, rows: [] },
          },
        },
      },
      {
        id: "n_log_conf",
        type: "data_store",
        position: { x: 1000, y: 500 },
        data: {
          label: "Log confirmed",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: { status: "confirmed", last_contact_at: "{{ globals.ts }}" },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_chg_out",
        type: "telegram_output",
        position: { x: 760, y: 640 },
        data: {
          label: "Change edit",
          config: {
            text: "Sure — tell me the time that suits you best (e.g. \"2 PM Thursday\") and I'll re-propose your demo.",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: { inline: true, rows: [] },
          },
        },
      },
      {
        id: "n_chg_flag",
        type: "data_store",
        position: { x: 1000, y: 640 },
        data: {
          label: "Flag change_req",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: { pending_action: "changing_time", pending_msg: "{{ step.n_wait1.payload.messageRef.messageId }}", last_contact_at: "{{ globals.ts }}" },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_cxl_out",
        type: "telegram_output",
        position: { x: 760, y: 780 },
        data: {
          label: "Cancel delete",
          config: {
            text: "",
            deleteMessage: true,
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
          },
        },
      },
      {
        id: "n_log_cxl",
        type: "data_store",
        position: { x: 1000, y: 780 },
        data: {
          label: "Log cancelled",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: { status: "no_booking", last_contact_at: "{{ globals.ts }}" },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_price_out",
        type: "telegram_output",
        position: { x: 760, y: 920 },
        data: {
          label: "Price & plans",
          config: {
            text: "💰 Genzid pricing & plans\n\n🟢 Starter — Automation Agent for a single workflow\n🟡 Growth — AI Customer Support Copilot + Sales & Lead CRM\n🔵 Enterprise — Analytics & Reporting Suite + API Integration Platform\n\nPick a tier to lock it in:",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: {
              inline: true,
              rows: [[{ text: "🟢 Starter", callback_data: "tier_starter" }], [{ text: "🟡 Growth", callback_data: "tier_growth" }], [{ text: "🔵 Enterprise", callback_data: "tier_enterprise" }]],
            },
          },
        },
      },
      {
        id: "n_tier_st_out",
        type: "telegram_output",
        position: { x: 760, y: 1060 },
        data: {
          label: "Starter selected",
          config: {
            text: "Starter selected — Automation Agent for your first workflow.\n\nReady to book your demo?",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: {
              inline: true,
              rows: [[{ text: "✅ Confirm booking", callback_data: "confirm_booking" }], [{ text: "🕐 Change time", callback_data: "change_time" }], [{ text: "❌ Cancel", callback_data: "cancel" }]],
            },
          },
        },
      },
      {
        id: "n_tier_st_log",
        type: "data_store",
        position: { x: 1000, y: 1060 },
        data: {
          label: "Log budget Starter",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: { budget_tier: "Starter" },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_tier_g_out",
        type: "telegram_output",
        position: { x: 760, y: 1180 },
        data: {
          label: "Growth selected",
          config: {
            text: "Growth selected — AI Customer Support Copilot + Sales & Lead CRM.\n\nReady to book your demo?",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: {
              inline: true,
              rows: [[{ text: "✅ Confirm booking", callback_data: "confirm_booking" }], [{ text: "🕐 Change time", callback_data: "change_time" }], [{ text: "❌ Cancel", callback_data: "cancel" }]],
            },
          },
        },
      },
      {
        id: "n_tier_g_log",
        type: "data_store",
        position: { x: 1000, y: 1180 },
        data: {
          label: "Log budget Growth",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: { budget_tier: "Growth" },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_tier_e_out",
        type: "telegram_output",
        position: { x: 760, y: 1300 },
        data: {
          label: "Enterprise selected",
          config: {
            text: "Enterprise selected — Analytics & Reporting Suite + API Integration Platform.\n\nReady to book your demo?",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: {
              inline: true,
              rows: [[{ text: "✅ Confirm booking", callback_data: "confirm_booking" }], [{ text: "🕐 Change time", callback_data: "change_time" }], [{ text: "❌ Cancel", callback_data: "cancel" }]],
            },
          },
        },
      },
      {
        id: "n_tier_e_log",
        type: "data_store",
        position: { x: 1000, y: 1300 },
        data: {
          label: "Log budget Enterprise",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: { budget_tier: "Enterprise" },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_vld",
        type: "run_code",
        position: { x: 1680, y: 180 },
        data: {
          label: "Validate change",
          config: {
            code: "const lines = String({{ step.n_ag1.text }} ?? '').split('\\n');\nconst idx = lines.findIndex((l) => l.trim().startsWith('BOOKING:'));\nlet book = {};\ntry { book = JSON.parse(idx >= 0 ? lines[idx].trim().replace(/^BOOKING:/, '') : '{}') || {}; } catch { book = {}; }\nconst stored = ({{ step.n_state.rows }} || [])[0] || {};\nconst name = String(book.name ?? stored.customer_name ?? '').trim();\nconst product = String(book.product ?? stored.service ?? '').trim();\nconst time = String(book.time ?? '').trim();\nconst ok = (name && product && time) ? 1 : 0;\nconst firstName = name.split(/\\s+/)[0] || name;\nconst message = ok ? (firstName + ', shall I move your ' + product + ' demo to ' + time + '?') : `Hmm, I didn't catch a clear time — try something like \"2 PM Thursday\".`;\nreturn { name, product, time, ok, message, pendingMsg: String(stored.pending_msg ?? ''), ts: (globals && globals.ts) || null };",
            timeoutMs: 5000,
            retryCount: 1,
          },
        },
      },
      {
        id: "n_vld_sw",
        type: "switch",
        position: { x: 1920, y: 180 },
        data: {
          label: "Valid time?",
          config: {
            cases: {
              default: "default",
              cases: [
                { name: "ok", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_vok", leftValue: "{{ step.n_vld.ok }}", operator: { type: "number", operation: "equals" }, rightValue: 1 }] } },
              ],
            },
          },
        },
      },
      {
        id: "n_reprop",
        type: "telegram_output",
        position: { x: 2160, y: 100 },
        data: {
          label: "Re-propose (edit)",
          config: {
            text: "{{ step.n_vld.message }}",
            action: "typing",
            editMessageId: "{{ step.n_vld.pendingMsg }}",
            keyboard: {
              inline: true,
              rows: [[{ text: "✅ Confirm booking", callback_data: "confirm_booking" }], [{ text: "🕐 Change time", callback_data: "change_time" }], [{ text: "💰 Price & plans", callback_data: "price_plans" }], [{ text: "❌ Cancel", callback_data: "cancel" }]],
            },
          },
        },
      },
      {
        id: "n_upd_chg",
        type: "data_store",
        position: { x: 2400, y: 100 },
        data: {
          label: "Update lead time",
          config: {
            operation: "update",
            connection: "genzidlead",
            table: "leads",
            where: '{"chat_id":"{{ step.n_wait1.message.session_id }}"}',
            values: { meeting_time: "{{ step.n_vld.time }}", status: "offered", pending_action: "", last_contact_at: "{{ globals.ts }}" },
            retryCount: 1,
          },
        },
      },
      {
        id: "n_chg_fb",
        type: "telegram_output",
        position: { x: 2160, y: 260 },
        data: {
          label: "Ask again (edit)",
          config: {
            text: "{{ step.n_vld.message }}",
            action: "typing",
            editMessageId: "{{ step.n_vld.pendingMsg }}",
            keyboard: { inline: true, rows: [] },
          },
        },
      },
    ],
    edges: [
      { id: "v2g1", source: "n_tg1", target: "n_wait1" },
      { id: "v2g2", source: "n_wait1", target: "n_kind" },
      { id: "v2g3", source: "n_kind", sourceHandle: "message", target: "n_state" },
      { id: "v2g32", source: "n_kind", sourceHandle: "change_time_text", target: "n_chg_out" },
      { id: "v2g4", source: "n_state", target: "n_mem1" },
      { id: "v2g5", source: "n_state", target: "n_ag1" },
      { id: "v2g6", source: "n_mem1", target: "n_ag1", targetHandle: "memory" },
      { id: "v2g7", source: "n_ag1", target: "n_pend" },
      { id: "v2g8", source: "n_pend", sourceHandle: "default", target: "n_offer" },
      { id: "v2g9", source: "n_pend", sourceHandle: "changing_time", target: "n_vld" },
      { id: "v2g10", source: "n_offer", sourceHandle: "default", target: "n_reply" },
      { id: "v2g11", source: "n_offer", sourceHandle: "offer", target: "n_parse" },
      { id: "v2g12", source: "n_parse", target: "n_prop" },
      { id: "v2g13", source: "n_prop", target: "n_upsert_sw" },
      { id: "v2g33", source: "n_upsert_sw", sourceHandle: "insert", target: "n_log_offer" },
      { id: "v2g34", source: "n_upsert_sw", sourceHandle: "update", target: "n_log_offer_up" },
      { id: "v2g14", source: "n_kind", sourceHandle: "callback_query", target: "n_tap" },
      { id: "v2g15", source: "n_tap", sourceHandle: "confirm_booking", target: "n_conf_out" },
      { id: "v2g16", source: "n_conf_out", target: "n_log_conf" },
      { id: "v2g17", source: "n_tap", sourceHandle: "change_time", target: "n_chg_out" },
      { id: "v2g18", source: "n_chg_out", target: "n_chg_flag" },
      { id: "v2g19", source: "n_tap", sourceHandle: "cancel", target: "n_cxl_out" },
      { id: "v2g20", source: "n_cxl_out", target: "n_log_cxl" },
      { id: "v2g21", source: "n_tap", sourceHandle: "price_plans", target: "n_price_out" },
      { id: "v2g22", source: "n_tap", sourceHandle: "tier_starter", target: "n_tier_st_out" },
      { id: "v2g23", source: "n_tier_st_out", target: "n_tier_st_log" },
      { id: "v2g24", source: "n_tap", sourceHandle: "tier_growth", target: "n_tier_g_out" },
      { id: "v2g25", source: "n_tier_g_out", target: "n_tier_g_log" },
      { id: "v2g26", source: "n_tap", sourceHandle: "tier_enterprise", target: "n_tier_e_out" },
      { id: "v2g27", source: "n_tier_e_out", target: "n_tier_e_log" },
      { id: "v2g28", source: "n_vld", target: "n_vld_sw" },
      { id: "v2g29", source: "n_vld_sw", sourceHandle: "ok", target: "n_reprop" },
      { id: "v2g30", source: "n_reprop", target: "n_upd_chg" },
      { id: "v2g31", source: "n_vld_sw", sourceHandle: "default", target: "n_chg_fb" },
    ],
  },
  {
    id: "telegram-booking-concierge-v3",
    name: "Genzid Booking Concierge v3 — Tool Agent",
    business: "Telegram",
    description:
      "Minimal graph: the agent itself owns the database. The agent is given the data_store block as a tool (bound to the leads table), so it reads the lead row, detects change_time, validates the parsed time, INSERTs an offered row, and UPDATEs meeting_time / status / pending_action on its own between replies — no SELECT/UPDATE/validator/switch nodes on the canvas. The Telegram mapper already turns button taps into message.text, so one agent handles text AND taps; change-time re-proposals send a new card (this version trades edit-in-place for graph simplicity). A single switch (n_offer) routes to the plain reply or the proposal-with-buttons card, and that card's editMessageId is bound to the tapped message so confirm/change/cancel reply in place.",
    nodes: [
      { id: "n_tg1", type: "telegram_input", position: { x: 0, y: 300 }, data: { label: "Telegram On", config: {} } },
      { id: "n_wait1", type: "wait_for_inbound", position: { x: 240, y: 300 }, data: { label: "Current turn", config: { listen: "any" } } },
      { id: "n_mem1", type: "memory", position: { x: 480, y: 300 }, data: { label: "Booking memory", config: { sessionKey: "session", maxTurns: 20, query: "", remember: "" } } },
      {
        id: "n_ag1",
        type: "agent",
        position: { x: 720, y: 300 },
        data: {
          label: "Concierge (owns DB)",
          config: {
            provider: "workers-ai",
            model: "@cf/mistralai/mistral-small-3.1-24b-instruct",
            systemPrompt:
              "You are the sales concierge for Genzid Technologies — warm, persuasive and human. You drive the conversation: greet the customer, then ask ONE question at a time — their name, the Genzid product they want a demo of, and a preferred meeting time. Genzid products (never offer anything outside this list): Automation Agent, AI Customer Support Copilot, Sales & Lead CRM, Analytics & Reporting Suite, Enterprise API Integration Platform.\n\nYou have one tool: `data_store`, already bound to the `leads` table. THE CHAT ID FOR THIS CONVERSATION IS {{ step.n_wait1.message.session_id }}. Always include it in the `where` filter of every call. Columns: chat_id, customer_name, service, meeting_time, status, budget_tier, pending_action, pending_msg, last_contact_at. Pass `where` as a JSON string (e.g. {\"chat_id\":\"<CHAT ID>\"}) and `values` as a JSON object. Prefer UPDATING an existing row over INSERTING a second one.\n\nWorkflow:\n1. At the start of every conversation, call data_store (operation \"select\", where {\"chat_id\":\"<CHAT ID>\"}, limit 1) to read the lead row.\n2. If the incoming message is exactly \"change_time\": call data_store UPDATE setting pending_action to \"changing_time\" for this chat, then reply briefly: \"Sure — tell me the time that suits you best (e.g. \\\"2 PM Thursday\\\") and I'll re-propose your demo.\" Do NOT add a BOOKING line.\n3. If you just received a fresh time and pending_action is \"changing_time\": you already know their name and product from the lead — do NOT ask again. Call data_store UPDATE setting meeting_time to the new time, status to \"offered\", pending_action to \"\" for this chat, then reply with the pitch ending in the BOOKING line.\n4. If the incoming message is exactly \"confirm_booking\": call data_store UPDATE setting status to \"confirmed\" and last_contact_at to now, then reply only: \"✅ Confirmed! Your demo is booked with a Genzid specialist, who will message you here to prepare. Reply here anytime to change or cancel.\" No BOOKING line.\n5. If the incoming message is exactly \"cancel\": call data_store UPDATE setting status to \"no_booking\", reply briefly that the booking is cancelled. No BOOKING line.\n6. If the incoming message is exactly \"price_plans\" or a tier key: reply with the plans — Starter: Automation Agent for a single workflow; Growth: AI Customer Support Copilot + Sales & Lead CRM; Enterprise: Analytics & Reporting Suite + API Integration Platform. No BOOKING line.\n7. Otherwise (normal flow): when you know name, product, and time — if a lead row already exists, call data_store UPDATE (customer_name, service, meeting_time, status \"offered\", last_contact_at); if no row exists, call data_store INSERT (chat_id, customer_name, service, meeting_time, status \"offered\", last_contact_at). Then write your pitch and, as the VERY LAST LINE, add exactly: BOOKING:{\"name\":\"...\",\"product\":\"...\",\"time\":\"...\"}. That line is consumed by the system and hidden from the customer — never mention buttons, codes, markers, or that you are an AI. Emit the BOOKING line ONCE per booking.",
            prompt: "{{ step.n_wait1.message.text }}",
            tools: [{ key: "data_store", config: { connection: "genzidlead", table: "leads" } }],
            maxSteps: 6,
            memoryKey: "session",
            retryCount: 1,
          },
        },
      },
      {
        id: "n_offer",
        type: "switch",
        position: { x: 960, y: 300 },
        data: {
          label: "Offer ready?",
          config: {
            cases: {
              default: "default",
              cases: [
                { name: "offer", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "v3c_offer", leftValue: "{{ step.n_ag1.text }}", operator: { type: "string", operation: "contains" }, rightValue: "BOOKING:" }] } },
              ],
            },
          },
        },
      },
      { id: "n_reply", type: "telegram_output", position: { x: 1220, y: 380 }, data: { label: "Reply (edit if tap)", config: { text: "{{ step.n_ag1.text }}", action: "typing", editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}", keyboard: { inline: true, rows: [] } } } },
      {
        id: "n_parse",
        type: "run_code",
        position: { x: 1240, y: 220 },
        data: {
          label: "Parse offer line",
          config: {
            code: "const lines = String({{ step.n_ag1.text }} ?? '').split('\\n');\nconst idx = lines.findIndex((l) => l.trim().startsWith('BOOKING:'));\nlet book = {};\ntry { book = JSON.parse(idx >= 0 ? lines[idx].trim().replace(/^BOOKING:/, '') : '{}') || {}; } catch { book = {}; }\nconst pitch = lines.filter((_, i) => i !== idx).map((s) => s.trim()).filter(Boolean).join('\\n');\nconst name = String(book.name ?? '').trim();\nconst product = String(book.product ?? '').trim();\nconst time = String(book.time ?? '').trim();\nreturn {\n  name,\n  product,\n  time,\n  hasOffer: !!(name && product && time),\n  pitch,\n  message: pitch || ((name ? name + ', ' : '') + \"let's lock it in.\\n\\n📦 Product: \" + (product || 'TBD') + '\\n🗓 Meeting: ' + (time || 'TBD')),\n  ts: (globals && globals.ts) || null\n};",
            timeoutMs: 5000,
            retryCount: 1,
          },
        },
      },
      {
        id: "n_prop",
        type: "telegram_output",
        position: { x: 1500, y: 220 },
        data: {
          label: "Proposal + buttons",
          config: {
            text: "{{ step.n_parse.message }}",
            action: "typing",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: {
              inline: true,
              rows: [[{ text: "✅ Confirm booking", callback_data: "confirm_booking" }], [{ text: "🕐 Change time", callback_data: "change_time" }], [{ text: "💰 Price & plans", callback_data: "price_plans" }], [{ text: "❌ Cancel", callback_data: "cancel" }]],
            },
          },
        },
      },
    ],
    edges: [
      { id: "v3g1", source: "n_tg1", target: "n_wait1" },
      { id: "v3g2", source: "n_wait1", target: "n_ag1" },
      { id: "v3g3", source: "n_wait1", target: "n_mem1" },
      { id: "v3g4", source: "n_mem1", target: "n_ag1", targetHandle: "memory" },
      { id: "v3g5", source: "n_ag1", target: "n_offer" },
      { id: "v3g6", source: "n_offer", sourceHandle: "default", target: "n_reply" },
      { id: "v3g7", source: "n_offer", sourceHandle: "offer", target: "n_parse" },
      { id: "v3g8", source: "n_parse", target: "n_prop" },
    ]
  },
  {
    id: "content-digest",
    name: "Content Digest",
    business: "Media / Blog",
    description: "Scheduler → fetch a post → branch on status → AI summary + store → notify",
    nodes: [
      { id: "n_s1", type: "trigger_scheduler", position: { x: 0, y: 80 }, data: { label: "Scheduler", config: { mode: "cron", cron: "*/2 * * * *", timezone: "UTC" } } },
      { id: "n_h1", type: "http_request", position: { x: 260, y: 80 }, data: { label: "Fetch Post", config: { method: "GET", url: "https://jsonplaceholder.typicode.com/posts/1", retryCount: 1 } } },
      { id: "n_c1", type: "condition", position: { x: 520, y: 80 }, data: { label: "If 200", config: { conditions: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c1", leftValue: "{{ step.n_h1.status }}", operator: { type: "number", operation: "equals" }, rightValue: 200 }] } } } },
      { id: "n_a1", type: "ai", position: { x: 780, y: 20 }, data: { label: "AI Summary", config: { operation: "generate", provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", prompt: "Summarize this post title: {{ step.n_h1.body.title }}", temperature: 0.7, retryCount: 1 } } },
      { id: "n_d1", type: "data_store", position: { x: 780, y: 140 }, data: { label: "Store", config: { operation: "insert", connection: "platform", table: "response", values: { status: "{{ step.n_h1.status }}", title: "{{ step.n_h1.body.title }}" }, retryCount: 1 } } },
      { id: "n_chat", type: "chat_output", position: { x: 1040, y: 80 }, data: { label: "Chat Output", config: { channel: "web-chat", stream: true } } },
    ],
    edges: [
      { id: "e1", source: "n_s1", target: "n_h1" },
      { id: "e2", source: "n_h1", target: "n_c1" },
      { id: "e3", source: "n_c1", sourceHandle: "true", target: "n_a1" },
      { id: "e4", source: "n_c1", sourceHandle: "false", target: "n_d1" },
      { id: "e5", source: "n_a1", target: "n_chat" },
      { id: "e6", source: "n_d1", target: "n_chat" },
    ],
  },
  {
    id: "ecommerce-order",
    name: "E-commerce Order Pipeline",
    business: "E-commerce",
    description: "Webhook order → check stock → route reserve/reply → log order",
    nodes: [
      { id: "n_w1", type: "trigger_http_webhook", position: { x: 0, y: 80 }, data: { label: "Order Webhook", config: { method: "POST", path: "orders", respondImmediately: true } } },
      { id: "n_dq1", type: "data_store", position: { x: 260, y: 80 }, data: { label: "Lookup SKU", config: { operation: "select", connection: "platform", table: "inventory", where: '{"sku":"{{ step.n_w1.body.sku }}"}', limit: 1, retryCount: 1 } } },
      { id: "n_sw1", type: "switch", position: { x: 520, y: 80 }, data: { label: "Stock Check", config: { cases: { default: "default", cases: [{ name: "in_stock", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_in", leftValue: "{{ step.n_dq1.rows[0].qty }}", operator: { type: "number", operation: "gt" }, rightValue: 0 }] } }] } } } },
      { id: "n_h2", type: "http_request", position: { x: 780, y: 20 }, data: { label: "Reserve Stock", config: { method: "POST", url: "https://api.example.com/reserve", headers: { "Content-Type": "application/json" }, body: '{"sku":"{{ step.n_w1.body.sku }}"}', retryCount: 1 } } },
      { id: "n_ag1", type: "agent", position: { x: 780, y: 140 }, data: { label: "Out-of-stock Reply", config: { provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", systemPrompt: "You are a helpful shop assistant.", prompt: "Write an apology for {{ step.n_w1.body.sku }} being out of stock, and upsell a similar item.", tools: [], maxSteps: 3, memoryKey: "off", retryCount: 1 } } },
      { id: "n_ds2", type: "data_store", position: { x: 1040, y: 80 }, data: { label: "Log Order", config: { operation: "insert", connection: "platform", table: "orders", values: { orderId: "{{ step.n_w1.body.orderId }}", outcome: "{{ step.n_sw1.match }}" }, retryCount: 1 } } },
    ],
    edges: [
      { id: "e1", source: "n_w1", target: "n_dq1" },
      { id: "e2", source: "n_dq1", target: "n_sw1" },
      { id: "e3", source: "n_sw1", sourceHandle: "in_stock", target: "n_h2" },
      { id: "e4", source: "n_sw1", sourceHandle: "default", target: "n_ag1" },
      { id: "e5", source: "n_ag1", target: "n_ds2" },
      { id: "e6", source: "n_h2", target: "n_ds2" },
    ],
  },
  {
    id: "support-triage",
    name: "Support Ticket Triage",
    business: "Support / CRM",
    description: "Ticket webhook → AI classify → route by bucket → save + search KB",
    nodes: [
      { id: "n_wh1", type: "trigger_http_webhook", position: { x: 0, y: 80 }, data: { label: "Ticket Webhook", config: { method: "POST", path: "tickets", respondImmediately: true } } },
      { id: "n_ai1", type: "ai", position: { x: 260, y: 80 }, data: { label: "Classify", config: { operation: "generate", provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", prompt: "Classify this ticket as billing, tech, or general, and reply with just one word: {{ step.n_wh1.body.text }}", temperature: 0.3, retryCount: 1 } } },
      {
        id: "n_sw1", type: "switch", position: { x: 520, y: 80 }, data: {
          label: "Route", config: {
            cases: {
              default: "default", cases: [
                { name: "billing", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_b", leftValue: "{{ step.n_ai1.text }}", operator: { type: "string", operation: "contains" }, rightValue: "billing" }] } },
                { name: "tech", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_t", leftValue: "{{ step.n_ai1.text }}", operator: { type: "string", operation: "contains" }, rightValue: "tech" }] } },
              ]
            }
          }
        }
      },
      { id: "n_ds1", type: "data_store", position: { x: 780, y: 20 }, data: { label: "Save Ticket", config: { operation: "insert", connection: "platform", table: "tickets", values: { text: "{{ step.n_wh1.body.text }}", bucket: "{{ step.n_sw1.match }}", priority: "{{ step.n_ai1.text }}" }, retryCount: 1 } } },
      { id: "n_ws1", type: "web_search", position: { x: 780, y: 140 }, data: { label: "KB Search", config: { provider: "platform", query: "{{ step.n_wh1.body.text }}", count: 5, retryCount: 1 } } },
      { id: "n_chat1", type: "chat_output", position: { x: 1040, y: 80 }, data: { label: "Notify", config: { channel: "web-chat", stream: true } } },
    ],
    edges: [
      { id: "e1", source: "n_wh1", target: "n_ai1" },
      { id: "e2", source: "n_ai1", target: "n_sw1" },
      { id: "e3", source: "n_sw1", sourceHandle: "billing", target: "n_ds1" },
      { id: "e4", source: "n_sw1", sourceHandle: "tech", target: "n_ws1" },
      { id: "e5", source: "n_sw1", sourceHandle: "default", target: "n_ds1" },
      { id: "e6", source: "n_ds1", target: "n_chat1" },
      { id: "e7", source: "n_ws1", target: "n_chat1" },
    ],
  },
  {
    id: "saas-nurture",
    name: "SaaS Lead Nurture",
    business: "SaaS / Marketing",
    description: "New lead → AI personalized email → wait → log + follow up",
    nodes: [
      { id: "n_dc1", type: "trigger_data_change", position: { x: 0, y: 80 }, data: { label: "New Lead", config: { connection: "platform", table: "leads", watchMode: "platform", changeType: "insert", pollInterval: 60 } } },
      { id: "n_ai1", type: "ai", position: { x: 260, y: 80 }, data: { label: "Personalize", config: { operation: "generate", provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", prompt: "Write a welcome email for {{ step.n_dc1.payload.name }} interested in {{ step.n_dc1.payload.plan }}", temperature: 0.7, retryCount: 1 } } },
      { id: "n_http1", type: "http_request", position: { x: 520, y: 80 }, data: { label: "Send Email", config: { method: "POST", url: "https://api.example.com/email", headers: { "Content-Type": "application/json" }, body: '{"to":"{{ step.n_dc1.payload.email }}","body":"{{ step.n_ai1.text }}"}', retryCount: 1 } } },
      { id: "n_delay1", type: "delay", position: { x: 780, y: 80 }, data: { label: "Wait 2 days", config: { amount: 48, unit: "hours" } } },
      { id: "n_ds1", type: "data_store", position: { x: 1040, y: 40 }, data: { label: "Mark Sent", config: { operation: "insert", connection: "platform", table: "outreach", values: { leadId: "{{ step.n_dc1.payload.id }}", sent: true }, retryCount: 1 } } },
      { id: "n_chat1", type: "chat_output", position: { x: 1040, y: 140 }, data: { label: "Follow-up", config: { channel: "web-chat", stream: true } } },
    ],
    edges: [
      { id: "e1", source: "n_dc1", target: "n_ai1" },
      { id: "e2", source: "n_ai1", target: "n_http1" },
      { id: "e3", source: "n_http1", target: "n_delay1" },
      { id: "e4", source: "n_delay1", target: "n_ds1" },
      { id: "e5", source: "n_delay1", target: "n_chat1" },
    ],
  },
  {
    id: "analytics-reporter",
    name: "Analytics Reporter",
    business: "Analytics / Ops",
    description: "Every-2-min scheduler → fetch live market metrics → AI insights → save + archive → notify",
    nodes: [
      { id: "n_sched1", type: "trigger_scheduler", position: { x: 0, y: 80 }, data: { label: "Every 2 min", config: { mode: "cron", cron: "*/2 * * * *", timezone: "UTC" } } },
      { id: "n_http1", type: "http_request", position: { x: 260, y: 80 }, data: { label: "Fetch FX rates", config: { method: "GET", url: "https://open.er-api.com/v6/latest/USD", headers: { "Accept": "application/json" }, retryCount: 1 } } },
      { id: "n_ai1", type: "ai", position: { x: 520, y: 80 }, data: { label: "Market Insights", config: { operation: "generate", provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", prompt: "You are a market analyst. USD base rates: EUR {{ step.n_http1.body.rates.EUR }}, GBP {{ step.n_http1.body.rates.GBP }}, NGN {{ step.n_http1.body.rates.NGN }}, JPY {{ step.n_http1.body.rates.JPY }}. Write a 2-sentence daily cross-currency note on relative strength and any notable levels.", temperature: 0.4, retryCount: 1 } } },
      { id: "n_ds1", type: "data_store", position: { x: 780, y: 20 }, data: { label: "Save Report", config: { operation: "insert", connection: "platform", table: "fx_reports", values: { base: "{{ step.n_http1.body.base_code }}", eur: "{{ step.n_http1.body.rates.EUR }}", gbp: "{{ step.n_http1.body.rates.GBP }}", ngn: "{{ step.n_http1.body.rates.NGN }}", note: "{{ step.n_ai1.text }}" }, retryCount: 1 } } },
      { id: "n_media1", type: "media", position: { x: 780, y: 140 }, data: { label: "Archive", config: { operation: "put", key: "market-note", fileName: "daily.txt", contentType: "text/plain", data: "{{ step.n_ai1.text }}", retryCount: 1 } } },
      { id: "n_chat1", type: "chat_output", position: { x: 1040, y: 80 }, data: { label: "Notify", config: { channel: "web-chat", stream: true } } },
    ],
    edges: [
      { id: "e1", source: "n_sched1", target: "n_http1" },
      { id: "e2", source: "n_http1", target: "n_ai1" },
      { id: "e3", source: "n_ai1", target: "n_ds1" },
      { id: "e4", source: "n_ai1", target: "n_media1" },
      { id: "e5", source: "n_ds1", target: "n_chat1" },
      { id: "e6", source: "n_media1", target: "n_chat1" },
    ],
  },
  {
    id: "seed-inventory",
    name: "Seed Inventory",
    business: "E-commerce / Ops",
    description: "POST /seed → fetch a real product → insert into the shared \"inventory\" table the order flow reads from",
    nodes: [
      { id: "n_w1", type: "trigger_http_webhook", position: { x: 0, y: 80 }, data: { label: "Seed Webhook", config: { method: "POST", path: "seed", respondImmediately: true } } },
      { id: "n_http1", type: "http_request", position: { x: 260, y: 80 }, data: { label: "Fetch product", config: { method: "GET", url: "https://fakestoreapi.com/products/1", retryCount: 1 } } },
      { id: "n_ds1", type: "data_store", position: { x: 520, y: 80 }, data: { label: "Insert into inventory", config: { operation: "insert", connection: "platform", table: "inventory", values: { sku: "msg-{{ step.n_http1.body.id }}", name: "{{ step.n_http1.body.title }}", category: "{{ step.n_http1.body.category }}", price: "{{ step.n_http1.body.price }}", qty: 100 }, retryCount: 1 } } },
      { id: "n_chat1", type: "chat_output", position: { x: 780, y: 80 }, data: { label: "Log seeded", config: { channel: "web-chat", stream: false } } },
    ],
    edges: [
      { id: "e1", source: "n_w1", target: "n_http1" },
      { id: "e2", source: "n_http1", target: "n_ds1" },
      { id: "e3", source: "n_ds1", target: "n_chat1" },
    ],
  },
  {
    id: "prod-agent",
    name: "Production AI Agent",
    business: "AI / Ops",
    description: "Agent with durable memory + tools (web search, HTTP, storage) → research → persist → reply",
    nodes: [
      { id: "n_ci1", type: "chat_input", position: { x: 0, y: 120 }, data: { label: "Chat Input", config: { channel: "web-chat" } } },
      { id: "n_mem1", type: "memory", position: { x: 140, y: 0 }, data: { label: "Agent Memory", config: { sessionKey: "agent", maxTurns: 30, query: "preferences and prior answers", remember: "" } } },
      { id: "n_ag1", type: "agent", position: { x: 420, y: 80 }, data: { label: "AI Agent", config: { provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", systemPrompt: "You are a research analyst. Use available tools to gather up-to-date facts, then answer the user question concisely. Remember user preferences across sessions.", prompt: "{{ step.n_ci1.message }}", tools: ["web_search", "http_request", "data_store"], maxSteps: 6, memoryKey: "session", retryCount: 1 } } },
      { id: "n_ds1", type: "data_store", position: { x: 700, y: 140 }, data: { label: "Persist answer", config: { operation: "insert", connection: "platform", table: "research", values: { question: "{{ step.n_ci1.message }}", answer: "{{ step.n_ag1.text }}" }, retryCount: 1 } } },
      { id: "n_media1", type: "media", position: { x: 700, y: 20 }, data: { label: "Archive answer", config: { operation: "put", key: "answers", fileName: "latest.txt", contentType: "text/plain", data: "{{ step.n_ag1.text }}", retryCount: 1 } } },
      { id: "n_chat1", type: "chat_output", position: { x: 980, y: 80 }, data: { label: "Reply", config: { channel: "web-chat", stream: true, text: "{{ step.n_ag1.text }}" } } },
      { id: "n_wait1", type: "wait_for_inbound", position: { x: 1220, y: 80 }, data: { label: "Wait", config: {} } },
    ],
    edges: [
      { id: "e1", source: "n_ci1", target: "n_ag1" },
      { id: "e2", source: "n_mem1", target: "n_ag1", targetHandle: "memory" },
      { id: "e3", source: "n_ag1", target: "n_ds1" },
      { id: "e4", source: "n_ag1", target: "n_media1" },
      { id: "e5", source: "n_ag1", target: "n_chat1" },
      { id: "e6", source: "n_chat1", target: "n_wait1" },
      { id: "e7", source: "n_wait1", target: "n_ag1" },
    ],
  },
  {
    id: "concierge-copilot",
    name: "Concierge Copilot",
    business: "Support / Concierge",
    description: "Chat agent that opens and reads web pages with the browser tool, searches, checks your stored records, and remembers this conversation",
    nodes: [
      { id: "n_ci1", type: "chat_input", position: { x: 0, y: 120 }, data: { label: "Chat Input", config: { channel: "web-chat" } } },
      { id: "n_mem1", type: "memory", position: { x: 140, y: 0 }, data: { label: "This conversation", config: { sessionKey: "session", maxTurns: 20, query: "", remember: "" } } },
      { id: "n_ag1", type: "agent", position: { x: 420, y: 80 }, data: { label: "Concierge Agent", config: { provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", systemPrompt: "You are a courteous concierge. When the user asks about a specific website or article, use the browser tool to open the page and read it before answering. Use web_search for general facts, http_request to call APIs, and data_store to look up saved records. Keep answers short and cite what you found.", prompt: "{{ step.n_ci1.message }}", tools: ["browser", "web_search", "http_request", "data_store"], maxSteps: 8, memoryKey: "session", retryCount: 1 } } },
      { id: "n_ds1", type: "data_store", position: { x: 700, y: 140 }, data: { label: "Log exchange", config: { operation: "insert", connection: "platform", table: "concierge_log", values: { question: "{{ step.n_ci1.message }}", answer: "{{ step.n_ag1.text }}" }, retryCount: 1 } } },
      { id: "n_media1", type: "media", position: { x: 700, y: 20 }, data: { label: "Archive answer", config: { operation: "put", key: "concierge", fileName: "latest.txt", contentType: "text/plain", data: "{{ step.n_ag1.text }}", retryCount: 1 } } },
      { id: "n_chat1", type: "chat_output", position: { x: 980, y: 80 }, data: { label: "Reply", config: { channel: "web-chat", stream: true, text: "{{ step.n_ag1.text }}" } } },
      { id: "n_wait1", type: "wait_for_inbound", position: { x: 1220, y: 80 }, data: { label: "Wait", config: {} } },
    ],
    edges: [
      { id: "c1", source: "n_ci1", target: "n_ag1" },
      { id: "c2", source: "n_mem1", target: "n_ag1", targetHandle: "memory" },
      { id: "c3", source: "n_ag1", target: "n_ds1" },
      { id: "c4", source: "n_ag1", target: "n_media1" },
      { id: "c5", source: "n_ag1", target: "n_chat1" },
      { id: "c6", source: "n_chat1", target: "n_wait1" },
      { id: "c7", source: "n_wait1", target: "n_ag1" },
    ],
  },
  {
    id: "web-task-liveview",
    name: "Web Task + Live View",
    business: "Web automation",
    description: "Chat agent that does real tasks on the web with the browser tool (shopping, reading pages, forms, bookings), shows every page live in a floating Live View, and asks you to confirm before irreversible actions",
    nodes: [
      { id: "n_ci1", type: "chat_input", position: { x: 0, y: 120 }, data: { label: "Chat Input", config: { channel: "web-chat" } } },
      { id: "n_mem1", type: "memory", position: { x: 140, y: 0 }, data: { label: "This conversation", config: { sessionKey: "session", maxTurns: 30, query: "", remember: "" } } },
      { id: "n_ag1", type: "agent", position: { x: 420, y: 80 }, data: { label: "Web Task Agent", config: { provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", systemPrompt: "You are a web task assistant. Use the browser tool for any task on the web: shopping, reading and summarizing pages, filling forms, checking prices/availability, bookings, research. Choose the right url, drive it with the agentic action (give the browser a concrete goal), and let live view open automatically so the user can watch. Before irreversible actions — payments, purchases, sending, account changes — decide which pause the user wants: if the page itself needs human action (CAPTCHA, in-page payment, verification), pause with a browser handoff; otherwise ask in the chat and wait for the answer. Keep replies short and report outcomes/totals clearly.", prompt: "{{ step.n_ci1.message }}", tools: ["browser"], maxSteps: 10, memoryKey: "session", retryCount: 1 } } },
      { id: "n_chat1", type: "chat_output", position: { x: 980, y: 80 }, data: { label: "Reply", config: { channel: "web-chat", stream: true, text: "{{ step.n_ag1.text }}" } } },
      { id: "n_wait1", type: "wait_for_inbound", position: { x: 1220, y: 80 }, data: { label: "Wait", config: {} } },
    ],
    edges: [
      { id: "s1", source: "n_ci1", target: "n_ag1" },
      { id: "s2", source: "n_mem1", target: "n_ag1", targetHandle: "memory" },
      { id: "s3", source: "n_ag1", target: "n_chat1" },
      { id: "s4", source: "n_chat1", target: "n_wait1" },
      { id: "s5", source: "n_wait1", target: "n_ag1" },
    ],
  },
  {
    id: "order-scoring",
    name: "Order Scoring Pipeline",
    business: "E-commerce",
    description: "Order webhook + catalog lookup -> Custom Script scores the order -> route premium vs standard -> persist + notify",
    nodes: [
      { id: "n_w1", type: "trigger_http_webhook", position: { x: 0, y: 80 }, data: { label: "Order Webhook", config: { method: "POST", path: "orders", respondImmediately: true } } },
      { id: "n_h1", type: "http_request", position: { x: 260, y: 80 }, data: { label: "Fetch Catalog", config: { method: "GET", url: "https://fakestoreapi.com/products/1", retryCount: 1 } } },
      {
        id: "n_sc1", type: "run_code", position: { x: 520, y: 80 }, data: {
          label: "Score Order",
          config: {
            code: "const order = (input && input.order) || (input && typeof input === 'object' ? input : {});\nconst qty = Number(order.qty) || 0;\nconst unitPrice = Number(order.unitPrice) || 0;\nconst subtotal = Number((qty * unitPrice).toFixed(2));\nconst margin = order.category === 'premium' ? 0.55 : 0.3;\nconst gross = Number((subtotal * margin).toFixed(2));\nconst score = Math.min(100, Math.round((subtotal / 500) * 100));\nreturn {\n  orderId: order.id || 'unknown',\n  sku: order.sku || null,\n  qty,\n  unitPrice,\n  subtotal,\n  margin,\n  gross,\n  score,\n  verdict: score > 80 ? 'premium' : 'standard',\n  needsReview: qty > 100 || subtotal > 10000,\n  ts: (globals && globals.ts) || null\n};",
            timeoutMs: 5000,
          },
        }
      },
      {
        id: "n_sw1", type: "switch", position: { x: 780, y: 80 }, data: {
          label: "Route", config: {
            cases: {
              default: "default", cases: [
                { name: "premium", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_p", leftValue: "{{ step.n_sc1.score }}", operator: { type: "number", operation: "gt" }, rightValue: 80 }] } },
              ]
            }
          }
        },
      },
      { id: "n_a1", type: "ai", position: { x: 1040, y: 20 }, data: { label: "VIP Note", config: { operation: "generate", provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", prompt: "Write a short thank-you note for {{ step.n_sc1.orderId }} (order value {{ step.n_sc1.subtotal }}), mentioning priority handling. Two sentences, warm tone.", temperature: 0.7, retryCount: 1 } } },
      { id: "n_ds1", type: "data_store", position: { x: 1040, y: 80 }, data: { label: "Log Standard Order", config: { operation: "insert", connection: "platform", table: "orders_scored", values: { orderId: "{{ step.n_sc1.orderId }}", sku: "{{ step.n_sc1.sku }}", subtotal: "{{ step.n_sc1.subtotal }}", score: "{{ step.n_sc1.score }}", verdict: "{{ step.n_sc1.verdict }}", needsReview: "{{ step.n_sc1.needsReview }}" }, retryCount: 1 } } },
      { id: "n_ds2", type: "data_store", position: { x: 1040, y: 140 }, data: { label: "Log Premium Order", config: { operation: "insert", connection: "platform", table: "orders_scored", values: { orderId: "{{ step.n_sc1.orderId }}", sku: "{{ step.n_sc1.sku }}", subtotal: "{{ step.n_sc1.subtotal }}", score: "{{ step.n_sc1.score }}", verdict: "{{ step.n_sc1.verdict }}", note: "{{ step.n_a1.text }}" }, retryCount: 1 } } },
      { id: "n_chat1", type: "chat_output", position: { x: 1300, y: 80 }, data: { label: "Notify", config: { channel: "web-chat", stream: true } } },
    ],
    edges: [
      { id: "e1", source: "n_w1", target: "n_h1" },
      { id: "e2", source: "n_h1", target: "n_sc1" },
      { id: "e3", source: "n_sc1", target: "n_sw1" },
      { id: "e4", source: "n_sw1", sourceHandle: "premium", target: "n_a1" },
      { id: "e5", source: "n_sw1", sourceHandle: "default", target: "n_ds1" },
      { id: "e6", source: "n_a1", target: "n_ds2" },
      { id: "e7", source: "n_ds1", target: "n_chat1" },
      { id: "e8", source: "n_ds2", target: "n_chat1" },
    ],
  },
  {
    id: "lead-enrichment-pipeline",
    name: "Lead Enrichment Pipeline",
    business: "Data · AI",
    description: "A row added to a table → scored with a custom script → AI writes the pitch → routed by score → logged + notified. Edit the watched table, row filter, model and score threshold right in each block. Exercises data-return watch, row filtering, declared outputs, branching and logging.",
    nodes: [
      { id: "n_dc1", type: "trigger_data_change", position: { x: 0, y: 120 }, data: { label: "New Lead", config: { connection: "platform", table: "leads", watchMode: "platform", changeType: "insert", pollInterval: 60, rowFilter: { status: "new" }, declaredOutputs: [{ path: "row", label: "Changed row" }, { path: "kind", label: "Change kind" }] } } },
      {
        id: "n_sc1", type: "run_code", position: { x: 280, y: 80 }, data: {
          label: "Score Lead",
          config: {
            code: "const out = input && input.row ? input.row : (input && typeof input === 'object' ? input : {});\nconst qty = Number(out.qty) || 0;\nconst value = Number(out.value) || 0;\nconst score = Math.min(100, qty * 2 + Math.round(value / 100));\nreturn {\n  id: out.id ?? null,\n  name: out.name || 'unknown',\n  email: out.email || null,\n  company: out.company || null,\n  qty,\n  value,\n  score,\n  tier: score >= 70 ? 'premium' : 'standard',\n  ts: (globals && globals.ts) || null\n};",
            timeoutMs: 5000,
            retryCount: 1,
          },
        }
      },
      {
        id: "n_ai1", type: "ai", position: { x: 560, y: 20 }, data: {
          label: "Personalize Pitch",
          config: {
            operation: "generate", provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", temperature: 0.7,
            prompt: "Write a two-sentence personalized pitch for {{ step.n_sc1.name }} at {{ step.n_sc1.company }}, whose deal is worth {{ step.n_sc1.value }} with score {{ step.n_sc1.score }}. Warm, specific, short.",
            retryCount: 1,
          },
        }
      },
      {
        id: "n_cond1", type: "condition", position: { x: 840, y: 60 }, data: {
          label: "Deal > 70?", config: {
            conditions: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_deal", leftValue: "{{ step.n_sc1.score }}", operator: { type: "number", operation: "gt" }, rightValue: 70 }] },
          },
        }
      },
      { id: "n_ds1", type: "data_store", position: { x: 1120, y: 20 }, data: { label: "Log Premium", config: { operation: "insert", connection: "platform", table: "enriched_leads", values: { leadId: "{{ step.n_sc1.id }}", name: "{{ step.n_sc1.name }}", score: "{{ step.n_sc1.score }}", tier: "{{ step.n_sc1.tier }}", pitch: "{{ step.n_ai1.text }}" }, retryCount: 1 } } },
      { id: "n_ds2", type: "data_store", position: { x: 1120, y: 140 }, data: { label: "Log Standard", config: { operation: "insert", connection: "platform", table: "enriched_leads", values: { leadId: "{{ step.n_sc1.id }}", name: "{{ step.n_sc1.name }}", score: "{{ step.n_sc1.score }}", tier: "{{ step.n_sc1.tier }}" }, retryCount: 1 } } },
      { id: "n_chat1", type: "chat_output", position: { x: 1400, y: 80 }, data: { label: "Notify", config: { channel: "web-chat", stream: false, text: "Lead {{ step.n_sc1.name }} scored {{ step.n_sc1.score }} ({{ step.n_sc1.tier }}) — logged." } } },
    ],
    edges: [
      { id: "e1", source: "n_dc1", target: "n_sc1" },
      { id: "e2", source: "n_sc1", target: "n_ai1" },
      { id: "e3", source: "n_ai1", target: "n_cond1" },
      { id: "e4", source: "n_cond1", sourceHandle: "true", target: "n_ds1" },
      { id: "e5", source: "n_cond1", sourceHandle: "false", target: "n_ds2" },
      { id: "e6", source: "n_ds1", target: "n_chat1" },
      { id: "e7", source: "n_ds2", target: "n_chat1" },
    ],
  },
  {
    id: "product-watch-intelligence",
    name: "Product Watch Intelligence",
    business: "Browser · Data",
    description: "The best way to see the Browser block + live view: a product row is added → the agent opens its URL in a real browser, reads price/stock, and updates the row in place. Configure which column holds the URL and what fields to extract. Browser work shows live and can pause for human review.",
    nodes: [
      { id: "n_dc1", type: "trigger_data_change", position: { x: 0, y: 120 }, data: { label: "New Product", config: { connection: "platform", table: "products", watchMode: "platform", changeType: "insert", pollInterval: 60, rowFilter: { status: "new" }, declaredOutputs: [{ path: "row", label: "Changed row" }] } } },
      {
        id: "n_ag1", type: "agent", position: { x: 300, y: 60 }, data: {
          label: "Browser Analyst",
          config: {
            provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", systemPrompt: "You are a product intelligence agent. Open the product URL with the browser tool and read its current title, price and availability. Return ONLY valid JSON like {\"title\":\"...\",\"price\":\"...\",\"stock\":\"...\"} — no prose.",
            prompt: "Product record: {{ step.n_dc1.row }}. Open the url field and extract the current title, price and stock as JSON.",
            tools: ["browser"], maxSteps: 8, memoryKey: "off", retryCount: 1,
          },
        }
      },
      {
        id: "n_sc1", type: "run_code", position: { x: 580, y: 60 }, data: {
          label: "Parse Result",
          config: {
            code: "const t = String((input && input.text) ?? input ?? '');\nconst m = t.match(/\\{[\\s\\S]*\\}/);\nlet j = {};\ntry { j = m ? JSON.parse(m[0]) : {}; } catch { j = {}; }\nreturn {\n  title: String(j.title ?? '').slice(0, 200),\n  price: String(j.price ?? '').slice(0, 40),\n  stock: String(j.stock ?? '').slice(0, 40),\n  parseOk: !!m && !!(j.title || j.price || j.stock),\n  ts: (globals && globals.ts) || null\n};",
            timeoutMs: 5000,
            retryCount: 1,
          },
        }
      },
      { id: "n_ds1", type: "data_store", position: { x: 860, y: 60 }, data: { label: "Update Product", config: { operation: "update", connection: "platform", table: "products", where: '{"id":"{{ step.n_dc1.row.id }}"}', values: { status: "checked", title: "{{ step.n_sc1.title }}", price: "{{ step.n_sc1.price }}", stock: "{{ step.n_sc1.stock }}", inspected_at: "{{ step.n_sc1.ts }}" }, retryCount: 1 } } },
      { id: "n_chat1", type: "chat_output", position: { x: 1140, y: 60 }, data: { label: "Notify", config: { channel: "web-chat", stream: false, text: "Product {{ step.n_dc1.row.id }} inspected: {{ step.n_sc1.title }} at {{ step.n_sc1.price }} ({{ step.n_sc1.stock }})." } } },
    ],
    edges: [
      { id: "e1", source: "n_dc1", target: "n_ag1" },
      { id: "e2", source: "n_ag1", target: "n_sc1" },
      { id: "e3", source: "n_sc1", target: "n_ds1" },
      { id: "e4", source: "n_ds1", target: "n_chat1" },
    ],
  },
  {
    id: "webhook-research-desk",
    name: "Webhook Research Desk",
    business: "Webhook · Browser",
    description: "A webhook fires with a topic or URL → the agent browses the live page, extracts facts, parses them, archives to a datastore and fires a chat notification — end to end, retried. Change the webhook path, agent tools and the archive table to production shape.",
    nodes: [
      { id: "n_w1", type: "trigger_http_webhook", position: { x: 0, y: 120 }, data: { label: "Research Hook", config: { method: "POST", path: "research", respondImmediately: true } } },
      {
        id: "n_sc1", type: "run_code", position: { x: 280, y: 80 }, data: {
          label: "Shape Request",
          config: {
            code: "const b = input && typeof input === 'object' ? (input.body ?? input) : {};\nreturn {\n  topic: String(b.topic ?? '').slice(0, 300),\n  url: String(b.url ?? '').slice(0, 600),\n  requester: String(b.email ?? '').slice(0, 120) || 'anon'\n};",
            timeoutMs: 5000,
            retryCount: 1,
          },
        }
      },
      {
        id: "n_ag1", type: "agent", position: { x: 560, y: 40 }, data: {
          label: "Research Agent",
          config: {
            provider: "workers-ai", model: "@cf/meta/llama-3.2-3b-instruct", systemPrompt: "You are a meticulous research agent. Use the browser tool to open the given URL (or search the topic if no URL) and gather the key facts. Report three short findings (what it is, current status, and one notable detail), each one sentence.",
            prompt: "Topic: {{ step.n_sc1.topic }}. URL: {{ step.n_sc1.url }}",
            tools: ["browser", "web_search"], maxSteps: 8, memoryKey: "off", retryCount: 1,
          },
        }
      },
      { id: "n_ds1", type: "data_store", position: { x: 840, y: 60 }, data: { label: "Archive", config: { operation: "insert", connection: "platform", table: "research_log", values: { topic: "{{ step.n_sc1.topic }}", url: "{{ step.n_sc1.url }}", findings: "{{ step.n_ag1.text }}" }, retryCount: 1 } } },
      { id: "n_chat1", type: "chat_output", position: { x: 840, y: 140 }, data: { label: "Notify", config: { channel: "web-chat", stream: false, text: "Research complete for {{ step.n_sc1.topic }}:\n{{ step.n_ag1.text }}" } } },
    ],
    edges: [
      { id: "e1", source: "n_w1", target: "n_sc1" },
      { id: "e2", source: "n_sc1", target: "n_ag1" },
      { id: "e3", source: "n_ag1", target: "n_ds1" },
      { id: "e4", source: "n_ag1", target: "n_chat1" },
    ],
  },
  {
    id: "telegram-tier2-playground",
    name: "Telegram Tier 2 Playground",
    business: "Telegram",
    description: "Exercises the Telegram Tier 2 surface end to end: sends a poll and catches the vote (poll answer), sends inline buttons and catches the tap (callback), replies threaded to the tapped message and pins it, then shares a contact card and a location.",
    nodes: [
      { id: "n_tg1", type: "telegram_input", position: { x: 0, y: 120 }, data: { label: "Telegram On", config: {} } },
      { id: "n_poll", type: "telegram_output", position: { x: 320, y: 80 }, data: { label: "Send poll", config: { kind: "poll", pollConfig: { question: "Team lunch?", options: ["Pizza", "Sushi", "Tacos"], isAnonymous: false, allowsMultipleAnswers: false } } } },
      { id: "n_wvote", type: "wait_for_inbound", position: { x: 640, y: 80 }, data: { label: "Wait for vote", config: { listen: "poll_answer", channel: "telegram" } } },
      { id: "n_ackvote", type: "telegram_output", position: { x: 960, y: 80 }, data: { label: "Ack vote", config: { text: "Vote received (option {{ step.n_wvote.payload.optionIds }})." } } },
      { id: "n_btn", type: "telegram_output", position: { x: 1280, y: 80 }, data: { label: "Send buttons", config: { text: "Tap Yes or No", keyboard: { inline: true, rows: [[{ text: "Yes", callback_data: "yes" }, { text: "No", callback_data: "no" }]] } } } },
      { id: "n_wtap", type: "wait_for_inbound", position: { x: 1600, y: 80 }, data: { label: "Wait for tap", config: { listen: "callback_query", channel: "telegram" } } },
      { id: "n_acktap", type: "telegram_output", position: { x: 1920, y: 80 }, data: { label: "Ack tap", config: { text: "You tapped {{ step.n_wtap.payload.data }}.", replyToMessageId: "{{ step.n_wtap.payload.messageRef.messageId }}", pinMessage: true } } },
      { id: "n_contact", type: "telegram_output", position: { x: 2240, y: 80 }, data: { label: "Share contact", config: { kind: "contact", contactConfig: { phoneNumber: "+15551234567", firstName: "Ada" } } } },
      { id: "n_loc", type: "telegram_output", position: { x: 2560, y: 80 }, data: { label: "Send location", config: { kind: "location", locationConfig: { latitude: 51.5007, longitude: -0.1246 } } } },
    ],
    edges: [
      { id: "t1", source: "n_tg1", target: "n_poll" },
      { id: "t2", source: "n_poll", target: "n_wvote" },
      { id: "t3", source: "n_wvote", target: "n_ackvote" },
      { id: "t4", source: "n_ackvote", target: "n_btn" },
      { id: "t5", source: "n_btn", target: "n_wtap" },
      { id: "t6", source: "n_wtap", target: "n_acktap" },
      { id: "t7", source: "n_acktap", target: "n_contact" },
      { id: "t8", source: "n_contact", target: "n_loc" },
    ],
  },
  {
    id: "telegram-ai-poll-host",
    name: "AI Poll Host",
    business: "Telegram",
    description:
      "AI quiz bot with one agent doing both jobs. A text message (or a vote, turned into a 'VOTE: picked index' line by a small script) reaches the host agent: when drafting, it replies in prose and ends with a machine POLL line carrying the question, three options and a 1-based correct answer, a script parses and validates it (missing question, too few or duplicate options, length caps, no or out-of-range correct answer, plus a salvage pass for sloppy model JSON), and a good draft goes out as a real Telegram quiz card with no buttons attached (Telegram poll messages cannot be text-edited). When grading, the agent finds its own last POLL line in session memory, compares the picked index against the correct one, and replies Correct! or Not quite with the right answer; either way the text reply carries the Another quiz / All done buttons, and a tap switches on payload.data to edit that message in place with its buttons stripped. The empty deploy run falls through a silent default before any model call. Honest limits: in groups a vote is acknowledged in the voter's own private chat, grading uses the most recent quiz in the session, and no running score tally is invented (that upgrade needs a database).",
    nodes: [
      { id: "n_tg1", type: "telegram_input", position: { x: 0, y: 300 }, data: { label: "Telegram On", config: {} } },
      { id: "n_wait1", type: "wait_for_inbound", position: { x: 240, y: 300 }, data: { label: "Current turn", config: { listen: "any" } } },
      {
        id: "n_kind",
        type: "switch",
        position: { x: 480, y: 300 },
        data: {
          label: "Tap, vote or text?",
          config: {
            cases: {
              default: "silent",
              cases: [
                { name: "message", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_kind_msg", leftValue: "{{ step.n_wait1.type }}", operator: { type: "string", operation: "equals" }, rightValue: "message" }] } },
                { name: "poll_answer", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_kind_vote", leftValue: "{{ step.n_wait1.type }}", operator: { type: "string", operation: "equals" }, rightValue: "poll_answer" }] } },
                { name: "callback_query", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_kind_cb", leftValue: "{{ step.n_wait1.type }}", operator: { type: "string", operation: "equals" }, rightValue: "callback_query" }] } },
              ],
            },
          },
        },
      },
      { id: "n_mem1", type: "memory", position: { x: 720, y: 40 }, data: { label: "Chat memory", config: { sessionKey: "session", maxTurns: 20, query: "", remember: "" } } },
      {
        id: "n_in",
        type: "run_code",
        position: { x: 720, y: 300 },
        data: {
          label: "Draft or grade?",
          config: {
            code: "const ev = {{ step.n_wait1 }};\nconst kind = String(ev.type ?? '');\nif (kind === 'poll_answer') {\n  const ids = ev.payload && Array.isArray(ev.payload.optionIds) ? ev.payload.optionIds : [];\n  return { prompt: 'VOTE: the member picked option index(es) ' + JSON.stringify(ids) + '. Grade this vote now.' };\n}\nreturn { prompt: ev.message && ev.message.text ? String(ev.message.text) : '' };",
            timeoutMs: 5000,
            retryCount: 1,
          },
        },
      },
      {
        id: "n_host",
        type: "agent",
        position: { x: 960, y: 140 },
        data: {
          label: "Quiz host",
          config: {
            provider: "workers-ai",
            model: "@cf/meta/llama-3.2-3b-instruct",
            systemPrompt:
              "You are the host of a Telegram quiz chat. People message you however they like (greet you, chat, name a topic, ask you anything) and you respond naturally and warmly, short and in plain Telegram text (no markdown, no bullet lists, no headings, never mention being an AI or a template).\n\nDRAFTING: you have one special ability, to send a quiz card into the chat by ending your message with EXACTLY one machine line in this format:\nPOLL:{\"question\":\"<max 200 characters>\",\"options\":[\"<max 60 characters>\",\"<max 60 characters>\",\"<max 60 characters>\"],\"correct\":2}\nUse your judgment from the conversation: if they gave you a topic or asked for a quiz, send it without asking permission or narrowing them down first. If they're just greeting or chatting, chat with them; offer a quiz topic when it flows naturally.\nCard rules: exactly 3 options with exactly ONE factually correct answer among them; correct is the 1-based position of that answer (1, 2 or 3); pick a factual angle so one option is truly right, never an opinion; the options value MUST be a JSON array in square brackets exactly like the example (never a comma-separated string, never without the brackets), plain text, no numbering, no markdown fences, no other keys. The intro line before it (under 120 characters) is yours to write freely. Never repeat a question from this conversation.\n\nGRADING: when the input starts with 'VOTE:', the member voted on your quiz. Their picked index(es) [P] are 0-based; find your most recent quiz in the conversation history (your own POLL line), where correct is N (1-based), so they are right iff P+1 equals N. Reply in plain Telegram text with NO POLL line: start with 'Correct!' when right, or 'Not quite, the answer was <the option text at position N>.' when wrong, then one short warm sentence. If you cannot find your quiz in history, just say thanks for voting and invite another quiz.",
            prompt: "{{ step.n_in.prompt }}",
            tools: [],
            maxSteps: 3,
            memoryKey: "session",
            retryCount: 1,
          },
        },
      },
      {
        id: "n_offer",
        type: "switch",
        position: { x: 1220, y: 140 },
        data: {
          label: "Poll draft?",
          config: {
            cases: {
              default: "default",
              cases: [
                { name: "poll", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_offer", leftValue: "{{ step.n_host.text }}", operator: { type: "string", operation: "contains" }, rightValue: "POLL:" }] } },
              ],
            },
          },
        },
      },
      { id: "n_reply", type: "telegram_output", position: { x: 1500, y: 40 }, data: { label: "Chat reply", config: { text: "{{ step.n_host.text }}", action: "typing", keyboard: { inline: true, rows: [[{ text: "🔁 Another quiz", callback_data: "again" }], [{ text: "✅ All done", callback_data: "done" }]] } } } },
      {
        id: "n_parse",
        type: "run_code",
        position: { x: 1500, y: 240 },
        data: {
          label: "Parse POLL line",
          config: {
            code: "const lines = String({{ step.n_host.text }} ?? '').split('\\n');\nconst idx = lines.findIndex((l) => l.trim().startsWith('POLL:'));\nconst raw = idx >= 0 ? lines[idx].trim().replace(/^POLL:/, '').replace(/^```(?:json)?/i, '').replace(/```$/, '').trim() : '';\nlet poll = {};\ntry { poll = JSON.parse(raw) || {}; } catch { poll = {}; }\nif (!poll || typeof poll !== 'object' || Array.isArray(poll) || !poll.question || !Array.isArray(poll.options)) {\n  const base = raw.replace(/,\\s*\"correct\"\\s*:\\s*-?\\d+/, '');\n  const qm = base.match(/\"question\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"/);\n  const om = base.match(/\"options\"\\s*:\\s*(\\[[^\\]]{0,600}?\\]|(?:\"(?:[^\"\\\\]|\\\\.)*\"\\s*,?\\s*)+)/);\n  const cm = raw.match(/\"correct\"\\s*:\\s*(-?\\d+)/);\n  poll = {\n    question: qm ? qm[1] : '',\n    options: om ? (om[1].match(/\"(?:[^\"\\\\]|\\\\.)*\"/g) || []).map((s) => s.slice(1, -1)) : [],\n    correct: cm ? cm[1] : null,\n  };\n}\nconst intro = lines.filter((_, i) => i !== idx).map((s) => s.trim()).filter(Boolean).join('\\n');\nconst clean = (s, max) => String(s ?? '').replace(/\\\\\"/g, '\"').replace(/\\s+/g, ' ').trim().slice(0, max);\nconst question = clean(poll.question, 200);\nlet opts = Array.isArray(poll.options) ? poll.options.map(String) : [];\nif (opts.length === 1 && opts[0].includes(',')) opts = opts[0].split(',');\nconst seen = new Set();\nconst options = opts\n  .map((o) => clean(o, 60))\n  .filter((o) => {\n    const k = o.toLowerCase();\n    if (!o || seen.has(k)) return false;\n    seen.add(k);\n    return true;\n  })\n  .slice(0, 10);\nconst correctRaw = Number(poll.correct);\nconst correctIdx = Number.isInteger(correctRaw) && correctRaw >= 1 && correctRaw <= options.length ? correctRaw - 1 : -1;\nconst hasOffer = !!(question && options.length >= 2 && correctIdx >= 0);\nreturn {\n  hasOffer,\n  question,\n  options,\n  correctIdx,\n  intro,\n  reason: !question ? 'the draft had no question' : options.length < 2 ? 'the draft had fewer than two distinct options' : correctIdx < 0 ? 'the draft had no valid \"correct\" answer between 1 and ' + options.length : '',\n};",
            timeoutMs: 5000,
            retryCount: 1,
          },
        },
      },
      {
        id: "n_ok",
        type: "switch",
        position: { x: 1780, y: 240 },
        data: {
          label: "Draft usable?",
          config: {
            cases: {
              default: "default",
              cases: [
                { name: "poll", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_ok", leftValue: "{{ step.n_parse.hasOffer }}", operator: { type: "boolean", operation: "true" } }] } },
              ],
            },
          },
        },
      },
      {
        id: "n_prop",
        type: "telegram_output",
        position: { x: 2040, y: 140 },
        data: {
          label: "Send quiz",
          config: {
            kind: "poll",
            pollConfig: {
              question: "{{ step.n_parse.question }}",
              options: "{{ step.n_parse.options }}",
              isAnonymous: false,
              allowsMultipleAnswers: false,
              isQuiz: true,
              correct_option_id: "{{ step.n_parse.correctIdx }}",
              openPeriod: 300,
            },
          },
        },
      },
      {
        id: "n_retry",
        type: "telegram_output",
        position: { x: 2040, y: 340 },
        data: {
          label: "Retry hint",
            config: { text: "Sorry, I couldn't turn that into a quiz. Tell me the topic again and I'll try once more." },
        },
      },
      {
        id: "n_tap",
        type: "switch",
        position: { x: 720, y: 540 },
        data: {
          label: "Which button?",
          config: {
            cases: {
              default: "silent",
              cases: [
                { name: "again", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_again", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "again" }] } },
                { name: "done", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_done", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "done" }] } },
              ],
            },
          },
        },
      },
      {
        id: "n_again",
        type: "telegram_output",
        position: { x: 980, y: 460 },
        data: {
          label: "Ask next topic",
          config: {
            text: "Great! What should the next quiz be about? Just tell me the topic.",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: { inline: true, rows: [] },
          },
        },
      },
      {
        id: "n_done",
        type: "telegram_output",
        position: { x: 980, y: 620 },
        data: {
          label: "Sign off",
          config: {
            text: "All done, thanks for hanging out. Send a message anytime to start a new quiz.",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: { inline: true, rows: [] },
          },
        },
      },
    ],
    edges: [
      { id: "p1", source: "n_tg1", target: "n_wait1" },
      { id: "p2", source: "n_wait1", target: "n_kind" },
      { id: "p3", source: "n_kind", sourceHandle: "message", target: "n_in" },
      { id: "p4", source: "n_kind", sourceHandle: "poll_answer", target: "n_in" },
      { id: "p5", source: "n_kind", sourceHandle: "message", target: "n_mem1" },
      { id: "p6", source: "n_mem1", target: "n_host", targetHandle: "memory" },
      { id: "p7", source: "n_in", target: "n_host" },
      { id: "p8", source: "n_host", target: "n_offer" },
      { id: "p9", source: "n_offer", sourceHandle: "default", target: "n_reply" },
      { id: "p10", source: "n_offer", sourceHandle: "poll", target: "n_parse" },
      { id: "p11", source: "n_parse", target: "n_ok" },
      { id: "p12", source: "n_ok", sourceHandle: "poll", target: "n_prop" },
      { id: "p13", source: "n_ok", sourceHandle: "default", target: "n_retry" },
      { id: "p14", source: "n_kind", sourceHandle: "callback_query", target: "n_tap" },
      { id: "p15", source: "n_tap", sourceHandle: "again", target: "n_again" },
      { id: "p16", source: "n_tap", sourceHandle: "done", target: "n_done" },
    ],
  },
  {
    id: "telegram-field-kit",
    name: "Telegram Field Agent Kit",
    business: "Telegram",
    description:
      "Interactive test kit for the remaining Telegram output features, dressed as a spy field kit. Type brief / pin / fwd / boom / rep / contact / loc / safehouse: brief lists the kit, pin pins the notice, fwd forwards a briefing to your admin group (set the Forward node after applying), boom shows a self-destruct button that deletes its own message on tap, rep shows a call button that answers with a threaded reply, contact drops a handler contact card, loc pins the field position, safehouse drops a venue. Exercises pinMessage, forwardTo, deleteMessage, replyToMessageId, contactConfig, locationConfig and venueConfig, all with deterministic blocks, no agent.",
    nodes: [
      { id: "n_tg1", type: "telegram_input", position: { x: 0, y: 320 }, data: { label: "Telegram On", config: {} } },
      { id: "n_wait1", type: "wait_for_inbound", position: { x: 240, y: 320 }, data: { label: "Current turn", config: { listen: "any" } } },
      {
        id: "n_kind",
        type: "switch",
        position: { x: 480, y: 320 },
        data: {
          label: "Message or tap?",
          config: {
            cases: {
              default: "silent",
              cases: [
                { name: "message", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_kind_msg", leftValue: "{{ step.n_wait1.type }}", operator: { type: "string", operation: "equals" }, rightValue: "message" }] } },
                { name: "callback_query", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_kind_cb", leftValue: "{{ step.n_wait1.type }}", operator: { type: "string", operation: "equals" }, rightValue: "callback_query" }] } },
              ],
            },
          },
        },
      },
      {
        id: "n_cmds",
        type: "switch",
        position: { x: 720, y: 240 },
        data: {
          label: "Field command?",
          config: {
            cases: {
              default: "default",
              cases: [
                { name: "brief", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_brief", leftValue: "{{ step.n_wait1.message.text }}", operator: { type: "string", operation: "equals" }, rightValue: "brief" }] } },
                { name: "pin", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_pin", leftValue: "{{ step.n_wait1.message.text }}", operator: { type: "string", operation: "equals" }, rightValue: "pin" }] } },
                { name: "fwd", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_fwd", leftValue: "{{ step.n_wait1.message.text }}", operator: { type: "string", operation: "equals" }, rightValue: "fwd" }] } },
                { name: "boom", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_boom", leftValue: "{{ step.n_wait1.message.text }}", operator: { type: "string", operation: "equals" }, rightValue: "boom" }] } },
                { name: "rep", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_rep", leftValue: "{{ step.n_wait1.message.text }}", operator: { type: "string", operation: "equals" }, rightValue: "rep" }] } },
                { name: "contact", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_contact", leftValue: "{{ step.n_wait1.message.text }}", operator: { type: "string", operation: "equals" }, rightValue: "contact" }] } },
                { name: "loc", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_loc", leftValue: "{{ step.n_wait1.message.text }}", operator: { type: "string", operation: "equals" }, rightValue: "loc" }] } },
                { name: "safehouse", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_safe", leftValue: "{{ step.n_wait1.message.text }}", operator: { type: "string", operation: "equals" }, rightValue: "safehouse" }] } },
              ],
            },
          },
        },
      },
      { id: "n_brief", type: "telegram_output", position: { x: 1040, y: 40 }, data: { label: "Pin notice", config: { text: "MISSION NOTICE: stay sharp. This memo is pinned to HQ from now on.", pinMessage: true } } },
      { id: "n_fwd", type: "telegram_output", position: { x: 1040, y: 150 }, data: { label: "Forward to HQ", config: { text: "Briefing packed for HQ. If it landed in your admin group, forward is operational.", forwardTo: "@REPLACE_WITH_ADMIN_GROUP" } } },
      { id: "n_boom", type: "telegram_output", position: { x: 1040, y: 260 }, data: { label: "Self-destruct memo", config: { text: "Warning: this memo carries classified cargo. Tap Detonate to self-destruct.", keyboard: { inline: true, rows: [[{ text: "💣 Detonate", callback_data: "boom" }]] } } } },
      { id: "n_call", type: "telegram_output", position: { x: 1040, y: 380 }, data: { label: "Incoming call", config: { text: "Incoming call, agent. Tap Answer to respond on the secure line.", keyboard: { inline: true, rows: [[{ text: "📞 Answer", callback_data: "rep" }]] } } } },
      { id: "n_contact", type: "telegram_output", position: { x: 1040, y: 500 }, data: { label: "Handler contact", config: { kind: "contact", contactConfig: { phoneNumber: "+15551234567", firstName: "Agent", lastName: "M" } } } },
      { id: "n_loc", type: "telegram_output", position: { x: 1040, y: 600 }, data: { label: "Field position", config: { kind: "location", locationConfig: { latitude: 51.5007, longitude: -0.1246 } } } },
      { id: "n_safe", type: "telegram_output", position: { x: 1040, y: 700 }, data: { label: "Safe house", config: { kind: "venue", venueConfig: { latitude: 51.5007, longitude: -0.1246, title: "Safe House: Westminster" } } } },
      { id: "n_briefing", type: "telegram_output", position: { x: 1040, y: 800 }, data: { label: "Kit briefing", config: { text: "Field kit ready, agent. Commands: brief, pin, fwd, boom, rep, contact, loc, safehouse." } } },
      {
        id: "n_taps",
        type: "switch",
        position: { x: 720, y: 560 },
        data: {
          label: "Which button?",
          config: {
            cases: {
              default: "silent",
              cases: [
                { name: "boom", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_boom", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "boom" }] } },
                { name: "rep", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_rep", leftValue: "{{ step.n_wait1.payload.data }}", operator: { type: "string", operation: "equals" }, rightValue: "rep" }] } },
              ],
            },
          },
        },
      },
      { id: "n_dust", type: "telegram_output", position: { x: 1040, y: 900 }, data: { label: "Self-destruct", config: { deleteMessage: true, editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}" } } },
      { id: "n_secure", type: "telegram_output", position: { x: 1040, y: 1000 }, data: { label: "Secure answer", config: { text: "Copy that. Threaded and secure.", replyToMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}" } } },
    ],
    edges: [
      { id: "e1", source: "n_tg1", target: "n_wait1" },
      { id: "e2", source: "n_wait1", target: "n_kind" },
      { id: "e3", source: "n_kind", sourceHandle: "message", target: "n_cmds" },
      { id: "e4", source: "n_kind", sourceHandle: "callback_query", target: "n_taps" },
      { id: "e5", source: "n_cmds", sourceHandle: "brief", target: "n_briefing" },
      { id: "e6", source: "n_cmds", sourceHandle: "pin", target: "n_brief" },
      { id: "e7", source: "n_cmds", sourceHandle: "fwd", target: "n_fwd" },
      { id: "e8", source: "n_cmds", sourceHandle: "boom", target: "n_boom" },
      { id: "e9", source: "n_cmds", sourceHandle: "rep", target: "n_call" },
      { id: "e10", source: "n_cmds", sourceHandle: "contact", target: "n_contact" },
      { id: "e11", source: "n_cmds", sourceHandle: "loc", target: "n_loc" },
      { id: "e12", source: "n_cmds", sourceHandle: "safehouse", target: "n_safe" },
      { id: "e13", source: "n_cmds", sourceHandle: "default", target: "n_briefing" },
      { id: "e14", source: "n_taps", sourceHandle: "boom", target: "n_dust" },
      { id: "e15", source: "n_taps", sourceHandle: "rep", target: "n_secure" },
    ],
  },
  {
    id: "alert-run-failure",
    name: "Alert Test (Run Failure)",
    business: "Ops",
    description: "Deliberate platform-failure demo: Telegram On → HTTP request with an unparseable URL (fetch throws TypeError, the node fails for real, not an ok:false response). Send one message and the run fails at the HTTP node, firing the platform's [run] failure alert (docs/observability-v1.md). Fix or delete the HTTP node when you're done testing.",
    nodes: [
      { id: "n_tg1", type: "telegram_input", position: { x: 0, y: 80 }, data: { label: "Telegram On", config: {} } },
      { id: "n_h1", type: "http_request", position: { x: 320, y: 80 }, data: { label: "Fails On Purpose", config: { method: "GET", url: "not-a-url" } } },
      { id: "n_out1", type: "telegram_output", position: { x: 640, y: 80 }, data: { label: "Telegram Out", config: { text: "never reached — the run fails at the HTTP node" } } },
    ],
    edges: [
      { id: "e1", source: "n_tg1", target: "n_h1" },
      { id: "e2", source: "n_h1", target: "n_out1" },
    ],
  },
];
