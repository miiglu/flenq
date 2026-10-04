// Flenq engine — the graph interpreter + executors (spec §6). Deployment-free:
// the interpreter only needs a `Step` surface (Workflows in production, inline
// in tests).

export * from "./types";
export { Interpreter, type InterpreterOptions, callFlowImpl } from "./interpreter";
export type {
  CallFlowContext,
  CallFlowFn,
  CallFlowRequest,
  CallFlowResult,
} from "./types";
export { buildRegistry, type Adapters } from "./registry";
export { webSearchExecutor, type WebSearchOptions, type WebSearchRequest } from "./executors/webSearch";
export { conditionExecutor, delayExecutor } from "./executors/logic";
export { agentExecutor, describeTools, blockToolSchema } from "./executors/agent";
export { runBuilderAgent, type BuilderToolDef, type RunBuilderOptions, type RunBuilderResult } from "./executors/builder";
export { httpExecutor } from "./executors/http";
export { aiExecutor, type AiAdapter, type MediaRef, type NativeToolDef, type AiToolCall, MODEL_CONTEXT_WINDOWS, MODEL_MAX_OUTPUTS, MODEL_METRICS, type ModelMetrics, MODEL_VISION, DEFAULT_VISION_MODEL, visionModelFor, visionDisabled, toMediaRefs, contextWindowFor, estimateTokens, OUTPUT_RESERVE_TOKENS, maxOutputTokensFor, resolveMaxOutputTokens, modelMetricsFor, budgetMaxTokens, parseContextOverflow, type MaxTokensBudget, DEFAULT_MAX_OUTPUT_TOKENS } from "./executors/ai";
export { visionExecutor } from "./executors/vision";
export { imageGenExecutor } from "./executors/image-gen";
export { browserExecutor, type BrowserAdapter, type BrowserTurnContext, type ChallengeKind, type ChallengePolicy, type ChallengeSnapshot, classifyChallenge, challengeInText, CHALLENGE_PROBE_JS, type QuickActionKind } from "./executors/browser";
export { dataExecutor, type DataAdapter } from "./executors/data";
export {
  chatInputExecutor,
  chatOutputExecutor,
  type ChatAdapter,
  type ChatPoll,
  type ChatContact,
  type ChatLocation,
  type ChatVenue,
} from "./executors/chat";
export { mediaExecutor, type MediaAdapter } from "./executors/media";
export { customExecutor } from "./executors/custom";
export { runCodeExecutor, type CodeRunnerAdapter, type CodeRunnerRequest, type CodeRunnerResult } from "./executors/runCode";
export { parseCron, cronNextFire, isDue, type Cron } from "./executors/cron";
export { type SchedulerAdapter, type Schedule, type DueEvent, scheduleNextFire } from "./executors/scheduler";
export { InMemoryStore, type MemoryStore, type MemoryTurn } from "./memory";
