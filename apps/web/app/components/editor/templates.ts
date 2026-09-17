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
    name: "Telegram Booking Concierge",
    business: "Telegram",
    description:
      "Production-grade button lifecycle on Telegram (Tier 1 test canvas): the agent runs every turn with per-chat memory, proposes a slot, and attaches Confirm / Change time / Cancel buttons. Button taps wake the flow, route on the tapped code, and edit (or delete) the tapped message — stripped of its buttons — using callback messageRef, so confirm/change/cancel resolve a previous turn's message without any hardcoded text.",
    nodes: [
      { id: "n_tg1", type: "telegram_input", position: { x: 0, y: 160 }, data: { label: "Telegram On", config: {} } },
      { id: "n_wait1", type: "wait_for_inbound", position: { x: 260, y: 160 }, data: { label: "Current turn", config: { listen: "any" } } },
      { id: "n_mem1", type: "memory", position: { x: 260, y: 0 }, data: { label: "Booking memory", config: { sessionKey: "session", maxTurns: 20, query: "", remember: "" } } },
      {
        id: "n_ag1",
        type: "agent",
        position: { x: 520, y: 160 },
        data: {
          label: "Booking Agent",
          config: {
            provider: "workers-ai",
            model: "@cf/meta/llama-3.2-3b-instruct",
            systemPrompt:
              "You are the booking concierge. You manage one booking per conversation using the chat history as your source of truth. When the user asks to book: propose one specific slot and tell them to pick an action below. Button taps arrive to you as codes — confirm_booking means the user confirmed the offered slot, change_time means they want a different slot, cancel means no booking should be made. On confirm_booking: confirm the booking in one line, naming the slot you previously offered. On change_time: propose a different slot in one line. On cancel: acknowledge that nothing is booked. Otherwise answer the user's text directly. Reply in one short line; never mention the button codes.",
            prompt: "{{ step.n_wait1.message.text }}",
            tools: [],
            maxSteps: 3,
            memoryKey: "session",
            retryCount: 1,
          },
        },
      },
      {
        id: "n_kind",
        type: "switch",
        position: { x: 780, y: 160 },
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
        id: "n_msg_out",
        type: "telegram_output",
        position: { x: 1040, y: 80 },
        data: {
          label: "Reply + options",
          config: {
            text: "{{ step.n_ag1.text }}",
            action: "typing",
            keyboard: {
              inline: true,
              rows: [[{ text: "Confirm booking", callback_data: "confirm_booking" }, { text: "Change time", callback_data: "change_time" }, { text: "Cancel", callback_data: "cancel" }]],
            },
          },
        },
      },
      {
        id: "n_tap",
        type: "switch",
        position: { x: 780, y: 340 },
        data: {
          label: "Which button?",
          config: {
            cases: {
              default: "default",
              cases: [
                { name: "cancel", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_tap_cancel", leftValue: "{{ step.n_wait1.message.text }}", operator: { type: "string", operation: "equals" }, rightValue: "cancel" }] } },
              ],
            },
          },
        },
      },
      {
        id: "n_tap_out",
        type: "telegram_output",
        position: { x: 1040, y: 260 },
        data: {
          label: "Edit tapped message",
          config: {
            text: "{{ step.n_ag1.text }}",
            action: "typing",
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
            keyboard: { inline: true, rows: [] },
          },
        },
      },
      {
        id: "n_cancel_out",
        type: "telegram_output",
        position: { x: 1040, y: 400 },
        data: {
          label: "Delete tapped message",
          config: {
            text: "{{ step.n_ag1.text }}",
            deleteMessage: true,
            editMessageId: "{{ step.n_wait1.payload.messageRef.messageId }}",
          },
        },
      },
    ],
    edges: [
      { id: "e1", source: "n_tg1", target: "n_wait1" },
      { id: "e2", source: "n_wait1", target: "n_ag1" },
      { id: "e3", source: "n_mem1", target: "n_ag1", targetHandle: "memory" },
      { id: "e4", source: "n_ag1", target: "n_kind" },
      { id: "e5", source: "n_kind", sourceHandle: "message", target: "n_msg_out" },
      { id: "e6", source: "n_kind", sourceHandle: "callback_query", target: "n_tap" },
      { id: "e7", source: "n_tap", sourceHandle: "default", target: "n_tap_out" },
      { id: "e8", source: "n_tap", sourceHandle: "cancel", target: "n_cancel_out" },
    ],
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
    description: "Daily scheduler → fetch live market metrics → AI insights → save + archive → notify",
    nodes: [
      { id: "n_sched1", type: "trigger_scheduler", position: { x: 0, y: 80 }, data: { label: "Daily 9am", config: { mode: "cron", cron: "0 9 * * *", timezone: "UTC" } } },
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
];
