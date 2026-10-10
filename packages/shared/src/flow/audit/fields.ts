import { getBlockType } from "../../catalog/blocks";
import { FIELD_RULES } from "./rules";
import { ANY_TOKEN_RE, BINDING_PREFIX_RE, STEP_REF_RE, isEmpty, isBinding } from "./util";
import type { AuditContext } from "./types";

const PLATFORM_PROVIDERS = new Set(["platform", "workers-ai"]);
const BYOK_TYPES = new Set(["agent", "ai", "web_search", "vision", "image_gen"]);

/** C. Fields — required fields, BYOK, secrets, bindings, structured configs. Fills ancestors. */
export function checkFields(ctx: AuditContext): void {
  const { graph, nodeById } = ctx;

  // Ancestors map (binding to a node that has not executed yet).
  {
    const reverse = new Map<string, string[]>();
    for (const e of ctx.validEdges) {
      const list = reverse.get(e.target) ?? [];
      list.push(e.source);
      reverse.set(e.target, list);
    }
    for (const n of graph.nodes) {
      const seen = new Set<string>();
      const stack = [...(reverse.get(n.id) ?? [])];
      while (stack.length > 0) {
        const id = stack.pop()!;
        if (seen.has(id) || id === n.id) continue;
        seen.add(id);
        for (const prev of reverse.get(id) ?? []) stack.push(prev);
      }
      ctx.ancestors.set(n.id, seen);
    }
  }

  for (const n of graph.nodes) {
    if (!getBlockType(n.type)) continue; // UNKNOWN_BLOCK_TYPE owns unknown types
    const cfg = (n.config ?? {}) as Record<string, unknown>;
    const label = n.name ?? n.type;

    // C1 — rules table.
    for (const rule of FIELD_RULES) {
      if (!rule.types.includes(n.type)) continue;
      if (rule.when && !rule.when(cfg)) continue;
      if (isEmpty(cfg[rule.path]) && !isBinding(cfg[rule.path])) {
        ctx.add({
          level: rule.level ?? "error",
          code: "FIELD_REQUIRED",
          nodeId: n.id,
          path: rule.path,
          message: rule.message,
          fix: rule.fix,
        });
      }
    }

    // data_store operation-conditional fields.
    if (n.type === "data_store") {
      const op = typeof cfg.operation === "string" && cfg.operation ? cfg.operation : "select";
      const need: string[] = op === "query" ? ["sql"] : op === "insert" || op === "update" ? ["table", "values"] : ["table"];
      for (const path of need) {
        if (isEmpty(cfg[path]) && !isBinding(cfg[path])) {
          ctx.add({
            level: "error",
            code: "FIELD_REQUIRED",
            nodeId: n.id,
            path,
            message: `Data store (${op}) has no ${path}`,
            fix: path === "sql" ? "write the SQL statement" : `set ${path}, or bind it from an earlier block`,
          });
        }
      }
    }

    // Agent prompts.
    if (n.type === "agent") {
      const noSys = isEmpty(cfg.systemPrompt) && !isBinding(cfg.systemPrompt);
      const noPrompt = isEmpty(cfg.prompt) && !isBinding(cfg.prompt);
      if (noSys && noPrompt) {
        ctx.add({
          level: "error",
          code: "AGENT_PROMPTS_EMPTY",
          nodeId: n.id,
          message: `"${label}" has neither a system prompt nor a user message`,
          fix: "set the system prompt (role) and user message (input), or bind the message from upstream",
        });
      } else if (noSys || noPrompt) {
        const missing = noSys ? "systemPrompt" : "prompt";
        ctx.add({
          level: "warning",
          code: "AGENT_PROMPT_ONE_EMPTY",
          nodeId: n.id,
          path: missing,
          message: `"${label}" has no ${missing === "systemPrompt" ? "system prompt" : "user message"}. Often this should be a binding to an earlier block`,
          fix: `type text into ${missing}, or bind {{ step.<id>.<field> }} from upstream`,
        });
      }
    }

    // BYOK api key.
    if (
      BYOK_TYPES.has(n.type) &&
      typeof cfg.provider === "string" &&
      cfg.provider &&
      !PLATFORM_PROVIDERS.has(cfg.provider) &&
      isEmpty(cfg.apiKey)
    ) {
      ctx.add({
        level: "error",
        code: "BYOK_APIKEY_MISSING",
        nodeId: n.id,
        path: "apiKey",
        message: `"${label}" uses provider "${cfg.provider}" but has no API key`,
        fix: "add the key, preferably as {{ secret:name }} from the vault",
      });
    }

    // Literal secrets.
    for (const [key, value] of Object.entries(cfg)) {
      if (!/apiKey/i.test(key)) continue;
      if (isEmpty(value) || isBinding(value)) continue;
      ctx.add({
        level: "warning",
        code: "LITERAL_SECRET",
        nodeId: n.id,
        path: key,
        message: `"${key}" on "${label}" looks like a raw key pasted into the block`,
        fix: "use a vault secret: {{ secret:name }}",
      });
    }

    // Binding references.
    const anc = ctx.ancestors.get(n.id) ?? new Set<string>();
    for (const [key, value] of Object.entries(cfg)) {
      const text =
        typeof value === "string"
          ? value
          : value !== null && value !== undefined && typeof value === "object"
            ? JSON.stringify(value)
            : "";
      if (!text || !text.includes("{{")) continue;
      for (const m of text.matchAll(STEP_REF_RE)) {
        const id = m[1];
        if (!nodeById.has(id)) {
          ctx.add({
            level: "error",
            code: "BINDING_MISSING_NODE",
            nodeId: n.id,
            path: key,
            message: `"${key}" on "${label}" references block "${id}", which is not on the canvas`,
            fix: "repoint the binding at an existing earlier block",
          });
        } else if (id !== n.id && !anc.has(id)) {
          ctx.add({
            level: "error",
            code: "BINDING_NOT_ANCESTOR",
            nodeId: n.id,
            path: key,
            message: `"${key}" on "${label}" reads from a block that runs AFTER it (or on another branch). The value would be empty`,
            fix: "wire the source block upstream of this one, or bind a different block",
          });
        }
      }
      for (const m of text.matchAll(ANY_TOKEN_RE)) {
        const inner = m[1];
        if (!BINDING_PREFIX_RE.test(inner)) {
          ctx.add({
            level: "warning",
            code: "MALFORMED_BINDING",
            nodeId: n.id,
            path: key,
            message: `"${key}" on "${label}" contains {{ … }} that is not a valid step/globals/secret binding`,
            fix: "use {{ step.<id>.<field> }}, {{ globals.<name> }}, or {{ secret:<name> }}",
          });
        }
      }
    }

    // Static options values.
    const block = getBlockType(n.type)!;
    for (const prop of block.properties ?? []) {
      if (prop.type !== "options") continue;
      if (!prop.options?.length || prop.loadOptionsMethod) continue;
      const value = cfg[prop.name];
      if (isEmpty(value) || isBinding(value)) continue;
      const allowed = prop.options.map((o) => String(o.value));
      if (!allowed.includes(String(value))) {
        ctx.add({
          level: "error",
          code: "BAD_OPTION_VALUE",
          nodeId: n.id,
          path: prop.name,
          message: `"${prop.name}" on "${label}" is "${String(value)}" which is not a valid choice`,
          fix: `use one of: ${allowed.join(", ")}`,
        });
      }
    }

    // Structured configs.
    if (n.type === "condition") {
      const cond = cfg.conditions as { conditions?: unknown[] } | undefined;
      const rules = cond && Array.isArray(cond.conditions) ? cond.conditions : null;
      if (!rules || rules.length === 0) {
        ctx.add({
          level: "error",
          code: "CONDITION_NO_RULES",
          nodeId: n.id,
          path: "conditions",
          message: `"${label}" has no conditions, so it cannot decide anything`,
          fix: "add at least one rule",
        });
      }
    }
    if (n.type === "switch" && ctx.switchWrapper(n).names.length === 0) {
      ctx.add({
        level: "error",
        code: "SWITCH_NO_CASES",
        nodeId: n.id,
        path: "cases",
        message: `"${label}" has no cases, so it cannot route anything`,
        fix: "add at least one case",
      });
    }
    if (n.type === "telegram_output") {
      auditTelegramConfig(ctx, n.id, label, cfg, "keyboard", {
        malformedCode: "TELEGRAM_KEYBOARD_MALFORMED",
        shapeCode: "TELEGRAM_KEYBOARD_SHAPE",
      });
      const kind = typeof cfg.kind === "string" && cfg.kind ? cfg.kind : "text";
      const kindPath =
        kind === "poll" ? "pollConfig" : kind === "contact" ? "contactConfig" : kind === "venue" ? "venueConfig" : kind === "location" ? "locationConfig" : null;
      if (kindPath) {
        auditTelegramConfig(ctx, n.id, label, cfg, kindPath, {
          malformedCode: "TELEGRAM_CONFIG_MALFORMED",
        });
      }

      // Terminal reply with nothing to send (only when unwired; a wired
      // upstream may feed it at run time; a delete sends no content).
      if ((ctx.incoming.get(n.id) ?? []).length === 0 && cfg.deleteMessage !== true) {
        const path = kindPath ?? "text";
        if (isEmpty(cfg[path]) && !isBinding(cfg[path])) {
          ctx.add({
            level: "error",
            code: "REPLY_NO_CONTENT",
            nodeId: n.id,
            path,
            message: `"${label}" has nothing to send. No message wired in and no ${path} set`,
            fix: `set ${path}, or wire an upstream block into it`,
          });
        }
      }
    }
    if (n.type === "chat_output" && (ctx.incoming.get(n.id) ?? []).length === 0) {
      if (isEmpty(cfg.text) && !isBinding(cfg.text)) {
        ctx.add({
          level: "error",
          code: "REPLY_NO_CONTENT",
          nodeId: n.id,
          path: "text",
          message: `"${label}" has nothing to send. No message wired in and no text set`,
          fix: "set text, or wire an upstream block into it",
        });
      }
    }
  }
}

/** Parse-check a telegram JSON config field; optionally require a `rows` array. */
function auditTelegramConfig(
  ctx: AuditContext,
  nodeId: string,
  label: string,
  cfg: Record<string, unknown>,
  path: string,
  codes: { malformedCode: string; shapeCode?: string },
): void {
  const raw = cfg[path];
  if (isEmpty(raw) || isBinding(raw)) return;
  let value: unknown = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      ctx.add({
        level: "error",
        code: codes.malformedCode,
        nodeId,
        path,
        message: `The ${path} on "${label}" is not valid JSON`,
        fix: "fix the JSON, or bind the config from an earlier block",
      });
      return;
    }
  }
  if (codes.shapeCode && value && typeof value === "object" && !Array.isArray((value as { rows?: unknown }).rows)) {
    ctx.add({
      level: "warning",
      code: codes.shapeCode,
      nodeId,
      path,
      message: `The ${path} on "${label}" has no rows array, so no buttons will show`,
      fix: 'add "rows": [ [ { "text": "…" } ] ]',
    });
  }
}
