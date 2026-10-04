import type { ExecutorRegistry, Executor } from "./types";
import { conditionExecutor, delayExecutor, switchExecutor, waitForInboundExecutor } from "./executors/logic";
import { httpExecutor } from "./executors/http";
import { aiExecutor, type AiAdapter } from "./executors/ai";
import { visionExecutor } from "./executors/vision";
import { imageGenExecutor } from "./executors/image-gen";
import { browserExecutor, type BrowserAdapter } from "./executors/browser";
import { dataExecutor, type DataAdapter } from "./executors/data";
import { chatInputExecutor, chatOutputExecutor, type ChatAdapter } from "./executors/chat";
import { mediaExecutor, type MediaAdapter } from "./executors/media";
import { agentExecutor } from "./executors/agent";
import { customExecutor } from "./executors/custom";
import { memoryExecutor } from "./executors/memoryNode";
import { webSearchExecutor, type WebSearchOptions } from "./executors/webSearch";
import { runCodeExecutor, type CodeRunnerAdapter } from "./executors/runCode";
import type { MemoryStore } from "./memory";
import type { ScriptResolver } from "./types";

/** Optional external adapters; when absent the executor returns a `fallback` result. */
export interface Adapters {
  ai?: AiAdapter;
  browser?: BrowserAdapter;
  data?: DataAdapter;
  chat?: ChatAdapter;
  media?: MediaAdapter;
  memory?: MemoryStore;
  /**
   * Managed-search wiring backing the `platform` web_search provider:
   * Cloudflare Web Search (`websearch`, via the AI binding + AI Gateway) by
   * default, with legacy fallbacks (Google CSE credentials, DuckDuckGo scrape).
   */
  search?: WebSearchOptions;
  /**
   * Custom Script (`run_code`) compute runner. When absent, the `run_code`
   * executor returns a clear "not configured" error.
   */
  codeRunner?: CodeRunnerAdapter;
  /**
   * Resolves saved custom-script bodies by id over the API bridge. When absent,
   * `run_code` nodes referencing a `scriptId` fail with "not configured".
   */
  resolveScript?: ScriptResolver;
}

/** Build the default executor registry from block type → executor. */
export function buildRegistry(adapters: Adapters = {}): ExecutorRegistry {
  const registry: ExecutorRegistry = {
    condition: conditionExecutor,
    delay: delayExecutor,
    switch: switchExecutor,
    wait_for_inbound: waitForInboundExecutor,
    http_request: httpExecutor,
    ai: aiExecutor(adapters.ai),
    vision: visionExecutor(adapters.ai),
    image_gen: imageGenExecutor(adapters.ai, adapters.media),
    browser: browserExecutor(adapters.browser),
    data_store: dataExecutor(adapters.data),
    media: mediaExecutor(adapters.media),
    web_search: webSearchExecutor(undefined, adapters.search),
    chat_input: chatInputExecutor,
    chat_output: chatOutputExecutor(adapters.chat),
    telegram_input: chatInputExecutor,
    telegram_output: chatOutputExecutor(adapters.chat, { channel: "telegram" }),
    agent: agentExecutor(adapters.ai, adapters.memory),
    memory: memoryExecutor(adapters.memory),
    custom: customExecutor,
    run_code: runCodeExecutor(adapters.codeRunner, adapters.resolveScript),
  };

  // Trigger blocks: their ingest is handled out-of-band (connector/queue); a
  // trigger node simply carries the run input into the graph.
  registry.trigger_http_webhook = passthroughTrigger;
  registry.trigger_scheduler = passthroughTrigger;
  registry.trigger_data_change = passthroughTrigger;

  return registry;
}

/** Trigger nodes are pass-through: the run input IS the trigger payload, enriched with status/ok. */
const passthroughTrigger: Executor = async (input) => {
  const base = (input.input ?? {}) as Record<string, unknown>;
  // All triggers report real status/ok so downstream condition can pick {{ step.<id>.status }}
  const status =
    input.nodeType === "trigger_scheduler"
      ? "fired"
      : input.nodeType === "trigger_data_change"
        ? "changed"
        : "received";
  return { status, ok: true, timestamp: (input.globals as Record<string, unknown>)?.ts ?? Date.now(), ...base };
};

export type { Executor };
