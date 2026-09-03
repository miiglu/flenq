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
      { id: "n_sw1", type: "switch", position: { x: 520, y: 80 }, data: { label: "Route", config: { cases: { default: "default", cases: [
        { name: "billing", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_b", leftValue: "{{ step.n_ai1.text }}", operator: { type: "string", operation: "contains" }, rightValue: "billing" }] } },
        { name: "tech", condition: { combinator: "and", options: { caseSensitive: true, typeValidation: "strict", version: 1 }, conditions: [{ id: "c_t", leftValue: "{{ step.n_ai1.text }}", operator: { type: "string", operation: "contains" }, rightValue: "tech" }] } },
      ] } } } },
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
];
