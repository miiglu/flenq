// Flenq shared — the type-level domain contract consumed by the editor,
// interpreter, connectors, and API (see packages/shared README).

// Block declaration schema (n8n baseline §1–2)
export * from "./block/block";

// Condition / IF grammar + evaluator (n8n baseline §3)
export * from "./conditions/schema";
export * from "./conditions/evaluator";
export * from "./conditions/switch";

// Conversation Message model (Langflow baseline §C2)
export * from "./message/message";
export * from "./message/media";

// Flow graph + binding resolution
export * from "./flow/graph";
export * from "./flow/audit";
export * from "./flow/bindings";
export * from "./flow/listen";
export * from "./flow/functionInputs";
export * from "./flow/triggers";
export * from "./flow/instanceId";
export * from "./flow/toolAttach";

// Core enums (channels, AI providers, groups)
export * from "./enums";

// Structured JSON logging (workers + connectors)
export * from "./observability/logger";

// Built-in block catalog
export * from "./catalog/blocks";

// Canonical option registries (providers, models, channels, connections) —
// shared by editor pickers and the builder engine's validation/hints
export * from "./catalog/model-options";

// D1 relational schema TS types (SQL migration lives in apps/api)
export * from "./db/schema";
