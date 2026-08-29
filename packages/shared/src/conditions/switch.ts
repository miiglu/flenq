/**
 * Switch / Router block grammar (n8n baseline §4 "Switch" node).
 *
 * A Switch routes an item to exactly one of several named output handles.
 * Each case is itself a condition schema (reusing the IF grammar): all the
 * case's rules are joined by its `combinator`, evaluated with the same
 * operator set as the If node. The first matching case wins; if none match,
 * the run follows the `default` handle.
 *
 * Output handles are the case `name`s plus the literal "default".
 */
import { z } from "zod";
import { ConditionSchema } from "./schema";

export const SwitchCase = z.object({
  /** Handle name — must be unique; becomes an output port label. */
  name: z.string().min(1),
  /** The condition that selects this case (same grammar as the If node). */
  condition: ConditionSchema.default({ combinator: "and", conditions: [], options: {} }),
});

export type SwitchCase = z.infer<typeof SwitchCase>;

export const SwitchSchema = z.object({
  /** Ordered cases; evaluation stops at the first match (n8n semantics). */
  cases: z.array(SwitchCase).default([]),
  /** Handle used when no case matches. */
  default: z.string().default("default"),
});

export type SwitchSchema = z.infer<typeof SwitchSchema>;
