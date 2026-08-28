/**
 * Condition / IF grammar — authoritative baseline borrowed from n8n's If node
 * (see borrowed-baseline-spec.md §3). The interpreter reduces a condition schema
 * to a boolean that routes an item to the `true` or `false` output.
 */
import { z } from "zod";

/** Supported value types (FilterOperatorType). */
export const FilterOperatorType = z.enum([
  "string",
  "number",
  "boolean",
  "array",
  "object",
  "dateTime",
  "any",
]);
export type FilterOperatorType = z.infer<typeof FilterOperatorType>;

/** Shorthand object mapping grouping operators per type for the editor. */
export const OPERATORS_BY_TYPE: Record<
  FilterOperatorType,
  readonly string[]
> = {
  string: [
    "empty", "notEmpty", "equals", "notEquals", "contains", "notContains",
    "startsWith", "notStartsWith", "endsWith", "notEndsWith", "regex", "notRegex",
  ],
  number: ["empty", "notEmpty", "equals", "notEquals", "gt", "lt", "gte", "lte"],
  dateTime: ["equals", "notEquals", "after", "before", "afterOrEquals", "beforeOrEquals"],
  boolean: ["empty", "notEmpty", "true", "false", "equals", "notEquals"],
  array: ["contains", "notContains", "lengthEquals", "lengthGt", "lengthLt"],
  object: ["empty", "notEmpty"],
  any: ["equals", "notEquals"],
};

export const OPERATOR = z.enum(Object.values(OPERATORS_BY_TYPE).flat() as [string, ...string[]]);
export type Operator = z.infer<typeof OPERATOR>;

export const Operator_ = z.object({
  type: FilterOperatorType,
  operation: OPERATOR,
});
export type Operator_ = z.infer<typeof Operator_>;

export const Condition = z.object({
  id: z.string().optional(),
  leftValue: z.unknown(),
  operator: Operator_,
  rightValue: z.unknown(),
});
export type Condition = z.infer<typeof Condition>;

export const ComparisonOptions = z.object({
  caseSensitive: z.boolean().default(true),
  leftValue: z.string().optional(),
  typeValidation: z.enum(["strict", "loose"]).default("strict"),
  version: z.number().default(1),
});
export type ComparisonOptions = z.infer<typeof ComparisonOptions>;

/** The full condition schema a condition node stores. */
export const ConditionSchema = z.object({
  options: ComparisonOptions.default({}),
  conditions: z.array(Condition).default([]),
  combinator: z.enum(["and", "or"]).default("and"),
});
export type ConditionSchema = z.infer<typeof ConditionSchema>;

/** Canonical example from n8n's builder hint (kept as a fixture). */
export const EXAMPLE_CONDITION: ConditionSchema = {
  combinator: "and",
  options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
  conditions: [
    { leftValue: "={{ step.trigger.body.price }}", rightValue: 30, operator: { type: "number", operation: "lt" } },
  ],
};
