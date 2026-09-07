/**
 * Flenq engine Worker entrypoint (spec §5.3 / §5.4). @see src/handlers.ts for
 * the route/consumer implementations; this file wires them up with the
 * runtime-specific entrypoints (Workflow, Durable Objects).
 */
import { handleFetch, queueMessages } from "./handlers";
import type { Env } from "./env";

export { AgentWorkflow } from "./workflow";
export { ChatSession } from "./durable/chat-session";
export { BuilderVoiceSession } from "./durable/builder-voice";
export { DataStore, DataStoreV2 } from "./durable/data-store";
export { PollTrigger } from "./durable/poll-trigger";
export { SchedulerTrigger } from "./durable/schedule-trigger";
export { MemoryDO } from "./durable/memory-do";

export default {
  fetch: handleFetch,
  queue: queueMessages,
} satisfies ExportedHandler<Env>;