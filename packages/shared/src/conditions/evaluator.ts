/**
 * Condition evaluator — reduces a single `Condition` (and then the whole
 * `ConditionSchema`) to a boolean. Used by the interpreter to pick the
 * `true`/`false` output edge.
 */
import type { Condition, ConditionSchema } from "./schema";

/** Runtime resolution context passed by the interpreter (bindings already resolved). */
export type ConditionContext = Record<string, unknown>;

function isString(v: unknown): v is string {
  return typeof v === "string";
}

function isEmpty(v: unknown): boolean {
  return v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
}

/** Compare strings honoring case sensitivity. */
function cmpStr(a: string, b: string, caseSensitive: boolean): number {
  if (!caseSensitive) {
    a = a.toLowerCase();
    b = b.toLowerCase();
  }
  return a.localeCompare(b);
}

/** Evaluate a single condition. `resolve` maps a left value's expression to a runtime value. */
export function evaluateCondition(
  cond: Condition,
  options: { caseSensitive: boolean; typeValidation: "strict" | "loose" },
  resolve: (value: unknown) => unknown = (v) => v,
): boolean {
  const left = resolve(cond.leftValue);
  const right = resolve(cond.rightValue);
  const { type, operation } = cond.operator;
  const cs = options.caseSensitive;

  switch (operation) {
    // empty / notEmpty for all types
    case "empty":
      return isEmpty(left);
    case "notEmpty":
      return !isEmpty(left);

    // boolean
    case "true":
      return left === true || left === "true";
    case "false":
      return left === false || left === "false";

    // string comparisons
    case "equals":
      if (type === "number") {
        const a = Number(left);
        const b = Number(right);
        return !Number.isNaN(a) && !Number.isNaN(b) ? a === b : String(left) === String(right);
      }
      if (type === "string") {
        return isString(left) && isString(right) && cmpStr(left, right, cs) === 0;
      }
      return left === right;
    case "notEquals":
      return !evaluateCondition({ ...cond, operator: { type, operation: "equals" } }, options, resolve);
    case "contains":
      if (type === "array" && Array.isArray(left)) return left.includes(right);
      return isString(left) && isString(right) && (cs ? left.includes(right) : left.toLowerCase().includes(right.toLowerCase()));
    case "notContains":
      return !evaluateCondition({ ...cond, operator: { type, operation: "contains" } }, options, resolve);
    case "startsWith":
      return isString(left) && isString(right) && cmpStr(left.slice(0, right.length), right, cs) === 0;
    case "notStartsWith":
      return !evaluateCondition({ ...cond, operator: { type, operation: "startsWith" } }, options, resolve);
    case "endsWith":
      return isString(left) && isString(right) && cmpStr(left.slice(-right.length), right, cs) === 0;
    case "notEndsWith":
      return !evaluateCondition({ ...cond, operator: { type, operation: "endsWith" } }, options, resolve);
    case "regex":
      if (!isString(left) || !isString(right)) return false;
      try {
        return new RegExp(right, cs ? undefined : "i").test(left);
      } catch {
        return false;
      }
    case "notRegex":
      return !evaluateCondition({ ...cond, operator: { type, operation: "regex" } }, options, resolve);

    // number
    case "gt": {
      const a = Number(left), b = Number(right);
      return !Number.isNaN(a) && !Number.isNaN(b) && a > b;
    }
    case "lt": {
      const a = Number(left), b = Number(right);
      return !Number.isNaN(a) && !Number.isNaN(b) && a < b;
    }
    case "gte": {
      const a = Number(left), b = Number(right);
      return !Number.isNaN(a) && !Number.isNaN(b) && a >= b;
    }
    case "lte": {
      const a = Number(left), b = Number(right);
      return !Number.isNaN(a) && !Number.isNaN(b) && a <= b;
    }

    // dateTime
    case "after": {
      const a = new Date(String(left)).getTime(), b = new Date(String(right)).getTime();
      return !Number.isNaN(a) && !Number.isNaN(b) && a > b;
    }
    case "before": {
      const a = new Date(String(left)).getTime(), b = new Date(String(right)).getTime();
      return !Number.isNaN(a) && !Number.isNaN(b) && a < b;
    }
    case "afterOrEquals": {
      const a = new Date(String(left)).getTime(), b = new Date(String(right)).getTime();
      return !Number.isNaN(a) && !Number.isNaN(b) && a >= b;
    }
    case "beforeOrEquals": {
      const a = new Date(String(left)).getTime(), b = new Date(String(right)).getTime();
      return !Number.isNaN(a) && !Number.isNaN(b) && a <= b;
    }

    // array length
    case "lengthEquals":
      return Array.isArray(left) && left.length === Number(right);
    case "lengthGt":
      return Array.isArray(left) && left.length > Number(right);
    case "lengthLt":
      return Array.isArray(left) && left.length < Number(right);

    default:
      return false;
  }
}

/** Evaluate the whole schema: conditions joined by and/or → single boolean. */
export function evaluateConditions(
  schema: Pick<ConditionSchema, "options" | "conditions" | "combinator">,
  resolve: (value: unknown) => unknown = (v) => v,
): boolean {
  const options = schema.options ?? { caseSensitive: true, typeValidation: "strict" as const };
  const results = schema.conditions.map((c) => evaluateCondition(c, options, resolve));
  if (schema.combinator === "or") return results.some(Boolean);
  return results.every(Boolean);
}
