/**
 * Block declaration model — the "block is declared, not hardcoded" layer.
 *
 * Every block type on the canvas is described by one `BlockType`. The editor
 * (form renderers), the interpreter (executor), and validation all consume the
 * same declaration. Change a declaration → the canvas re-renders a new block.
 *
 * Shape borrowed from n8n's node-definition model (see borrowed-baseline-spec.md §1–2).
 */
import { z } from "zod";

/** Property form field types (map to a Carbon form renderer each). */
export const PropertyType = z.enum([
  "string",
  "number",
  "boolean",
  "options",
  "collection",
  "filter",
  "code",
  "notice",
  "datetime",
]);
export type PropertyType = z.infer<typeof PropertyType>;

/**
 * Expression binding placeholder: a value may be a literal OR an expression
 * referencing a prior node's output, e.g. `{{step.<id>.<field>}}`.
 * The interpreter resolves these at runtime; the editor lets users toggle a
 * value to expression mode (n8n's `={{ ... }}`).
 */
export const EXPRESSION_RE = /^\s*(\{\{.*\}\})\s*$/;

/** Base shape every property option shares. */
const BaseProperty = z.object({
  name: z.string(),
  displayName: z.string(),
  description: z.string().optional(),
  // When the property references a prior node's output instead of a literal.
  isExpression: z.boolean().optional(),
  // The editor shows a click-to-insert binding picker ({{ step.<id>.<field> }})
  // on the field. Mark the properties whose typical value is a prior block's
  // output (e.g. editMessageId); literal-only fields leave it off.
  bindable: z.boolean().optional(),
  defaultValue: z.unknown().optional(),
  required: z.boolean().optional(),
});

export const Property = z.discriminatedUnion("type", [
  BaseProperty.extend({ type: z.literal("string"), placeholder: z.string().optional() }),
  BaseProperty.extend({ type: z.literal("number"), min: z.number().optional(), max: z.number().optional(), step: z.number().optional() }),
  BaseProperty.extend({ type: z.literal("boolean") }),
  BaseProperty.extend({
    type: z.literal("options"),
    options: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
    // With loadOptionsMethod (server-driven options, e.g. model list), options is empty at build time.
    loadOptionsMethod: z.string().optional(),
  }),
  BaseProperty.extend({
    type: z.literal("collection"),
    typeOptions: z
      .array(z.unknown())
      .optional()
      .describe("reusable sub-form definitions (parameters) the user can add"),
    options: z
      .array(BaseProperty.omit({ isExpression: true, defaultValue: true, required: true }))
      .optional(),
  }),
  BaseProperty.extend({
    type: z.literal("filter"),
    // The full condition schema lives in ../conditions.
    typeValidation: z.enum(["strict", "loose"]).optional(),
  }),
  BaseProperty.extend({
    type: z.literal("code"),
    language: z.enum(["js", "json", "javascript", "sql"]).optional().default("js"),
    placeholder: z.string().optional(),
  }),
  BaseProperty.extend({ type: z.literal("notice"), noticeText: z.string().optional() }),
  BaseProperty.extend({
    type: z.literal("datetime"),
    // Whether the renderer should also offer a time input (else date only).
    includeTime: z.boolean().optional().default(true),
    // Value format to persist. "iso" -> ISO-8601 string; "epochms" -> epoch ms number.
    format: z.enum(["iso", "epochms"]).optional().default("iso"),
    min: z.string().optional(),
    max: z.string().optional(),
  }),
  BaseProperty.extend({ type: z.literal("switch"), description: z.string().optional() }),
]);
export type Property = z.infer<typeof Property>;

/**
 * A block type declaration. `inputs`/`outputs` are connection ports;
 * `outputNames` label the wires (e.g. condition node's `["true","false"]`).
 */
export const BlockType = z.object({
  type: z.string(), // e.g. "condition", "ai", "http", "browser", "data", "delay"
  displayName: z.string(),
  description: z.string().optional(),
  group: z.string().optional(), // e.g. "logic", "ai", "data", "triggers", "chat"
  inputs: z.array(z.string()), // port names, e.g. ["main"]
  outputs: z.array(z.string()), // port names, e.g. ["main","main"]
  outputNames: z.array(z.string()).optional(), // e.g. ["true","false"]
  properties: z.array(Property),
  // Executor key the interpreter dispatches on (defaults to `type`).
  executor: z.string().optional(),
});
export type BlockType = z.infer<typeof BlockType>;

/**
 * Stored per-instance values for a node. Keys = property `name`s, literal or
 * expression strings. Optionally carries resolved values after a run.
 */
export type NodeConfig = Record<string, unknown>;

/** Marker interface: anything identifiable by a stable string. */
export interface HasType {
  type: string;
}
