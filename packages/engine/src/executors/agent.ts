import type { Executor, ExecutorInput, NodeOutput } from "../types";
import { runExecutor, field } from "./util";
import type { AiAdapter } from "./ai";
import { contextWindowFor, estimateTokens, OUTPUT_RESERVE_TOKENS } from "./ai";
import type { MemoryStore, MemoryTurn } from "../memory";
import { resolveMemoryScope } from "../memory";
import type { FunctionToolParam } from "@flenq/shared";

interface ToolDef {
  kind: "block" | "callable";
  subFlow?: string;
  /** Original display name if the tool key (`name`) was slugified at attach. */
  label?: string;
  /** Declared parameters for a callable (name/type/description). */
  schema?: FunctionToolParam[];
}

const SAFE_KEY_RE = /^[a-zA-Z0-9_-]+$/;

function parseSchema(raw: unknown): FunctionToolParam[] {
  if (!Array.isArray(raw)) return [];
  const out: FunctionToolParam[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.name !== "string" || !o.name.trim()) continue;
    out.push({
      name: o.name,
      type: (o.type as FunctionToolParam["type"]) ?? "any",
      ...(typeof o.description === "string" && o.description ? { description: o.description } : {}),
    });
  }
  return out;
}

/**
 * Normalizes the tools collection into a name → definition map. A tool is either
 * a built-in block type (string or `{blockType/type/value}`) or a user **callable
 * function** (`{name, subFlow}`) that runs a saved sub-flow via `callFlow`.
 * Callables are distinct from the `custom` block: the model invokes them by name
 * (ReAct `TOOL:`), whereas a custom block is wired onto the canvas.
 *
 * The stored `name` for a callable is a slug from the editor (`[a-zA-Z0-9_-]+`,
 * matching `TOOL_RE`); the original display name rides along as `label`. Legacy
 * entries may carry a display name as `name` — we fall back to `label`, then to
 * the sub-flow id, so the tool stays addressable.
 */
function resolveToolMap(config: Record<string, unknown>): Record<string, ToolDef> {
  const raw = config.tools;
  if (!Array.isArray(raw)) return {};
  const map: Record<string, ToolDef> = {};
  for (const item of raw) {
    if (typeof item === "string") {
      map[item] = { kind: "block" };
      continue;
    }
    if (item && typeof item === "object") {
      const o = item as Record<string, unknown>;
      const subFlow = (o.subFlow ?? o.ref) as string | undefined;
      const label = typeof o.label === "string" && o.label ? o.label : undefined;
      const claimed = (o.name ?? o.blockType ?? o.type ?? o.value) as string | undefined;
      if (!claimed) continue;
      let name: string | undefined =
        typeof claimed === "string" && SAFE_KEY_RE.test(claimed) ? claimed : undefined;
      if (!name && label && SAFE_KEY_RE.test(label)) name = label;
      if (!name && subFlow && SAFE_KEY_RE.test(subFlow)) name = subFlow;
      if (!name) continue;
      map[name] = {
        kind: subFlow ? "callable" : "block",
        ...(subFlow ? { subFlow } : {}),
        ...(label && label !== name ? { label } : {}),
        schema: parseSchema(o.schema),
      };
    }
  }
  return map;
}

/**
 * Renders the "Available tools:" block for the agent's system prompt, including
 * each callable's declared parameters so the model passes well-formed `TOOL:`
 * JSON arguments.
 */
export function describeTools(map: Record<string, ToolDef>): string {
  const names = Object.keys(map);
  if (!names.length) return "No tools available. Reply with the answer directly.";
  const lines = names.map((n) => {
    const d = map[n];
    const label = d.label ? ` (${d.label})` : "";
    const params = d.schema?.length
      ? ` — parameters: ${d.schema.map((p) => `${p.name}(${p.type})${p.description ? `: ${p.description}` : ""}`).join(", ")}`
      : "";
    return `- ${n}${label}${params}`;
  });
  return (
    `Available tools:\n${lines.join("\n")}\n` +
    "To use one, reply exactly:\nTOOL: <name>\n<json args>\n" +
    "For each tool, use exactly the listed parameter names and types."
  );
}

const TOOL_RE = /^TOOL:\s*([a-zA-Z0-9_-]+)\s*\n?([\s\S]*)$/i;
const ANSWER_RE = /^ANSWER:\s*([\s\S]*)$/i;

/**
 * Agent executor: a reason → tool → observe loop. Model-agnostic — it uses a
 * simple text protocol (TOOL: / ANSWER:) so it runs on any provider, native
 * function calling can be layered on later. Tools are other blocks invoked via
 * `input.toolRunner`.
 */
export const agentExecutor = (
  adapter: AiAdapter | undefined,
  memory?: MemoryStore,
): Executor => {
  return async (input: ExecutorInput): Promise<NodeOutput> => {
    return runExecutor(input, async (config, step) => {
      const provider = field<string>(config, "provider", "workers-ai");
      const model = field<string>(config, "model", "");
      const systemPrompt = field<string>(config, "systemPrompt", "");
      const userPrompt = field<string>(config, "prompt", "");
      const memoryKey = resolveMemoryScope(field<string>(config, "memoryKey", "session"), input.globals);
      const maxSteps = Math.max(1, Math.min(10, field<number>(config, "maxSteps", 5)));
      const toolMap = resolveToolMap(config);

      if (!adapter) {
        throw new Error("AI adapter not configured — the agent block needs the AI resource before it can reason");
      }

      const key = memoryKey ? `mem:${memoryKey}` : "";
      const history: MemoryTurn[] = key && memory ? await memory.load(key) : [];

      // Durable semantic recall (memory adapter). Enriches the prompt with
      // cross-session facts; empty when the binding is absent or finds nothing.
      let recalled = "";
      if (key && memory?.recall) {
        try {
          recalled = await memory.recall(key, userPrompt);
        } catch {
          recalled = "";
        }
      }

      const toolLines = describeTools(toolMap);
      const systemParts = [
        systemPrompt ? `You are an assistant. ${systemPrompt}` : "You are a helpful assistant.",
        toolLines,
        "When you have the final answer, reply exactly: ANSWER: <answer>",
      ];
      if (recalled) {
        systemParts.push(`## Recalled memory\nUse the following durable facts remembered from past sessions when relevant:\n${recalled}`);
      }
      const system = systemParts.join("\n\n");

      // Dynamic, per-model context budgeting. We estimate the tokens in the
      // full prompt (system + trimmed history + this run's turns) against the
      // model's real in-context window; when it would overflow we drop the
      // OLDEST history turns until it fits. Large-context models get more
      // turns, small ones get fewer — never a hardcoded count.
      const modelBudget = contextWindowFor(model) - OUTPUT_RESERVE_TOKENS;
      const keepWithin = (turnsList: MemoryTurn[]): MemoryTurn[] => {
        const result: MemoryTurn[] = [];
        let used = estimateTokens(system);
        // Walk from the newest turn backwards so the most recent context is
        // always kept; drop oldest once we exceed the model's budget.
        for (let i = turnsList.length - 1; i >= 0; i--) {
          const t = turnsList[i];
          const cost = estimateTokens(t.content) + 1;
          if (result.length > 0 && used + cost > modelBudget) break;
          result.unshift(t);
          used += cost;
        }
        return result;
      };

      // This run's persistable turns. `history` is already stored, so we only
      // append the turns produced now (avoids re-saving the whole history and
      // unbounded duplicate growth).
      const sessionTurns: MemoryTurn[] = [{ role: "user", content: userPrompt }];

      let finalText = "";
      for (let i = 0; i < maxSteps; i++) {
        const conversation = [
          `<<system>>\n${system}`,
          ...keepWithin([...history, ...sessionTurns]).map((t) => `<<${t.role}>>\n${t.content}`),
        ].join("\n\n");

        const out = await step(`agent:${provider}`, () =>
          adapter.generate({ provider, model, prompt: conversation, signal: input.signal }),
        );
        const text = out.text.trim();

        const toolMatch = text.match(TOOL_RE);
        if (toolMatch && toolMatch[1] in toolMap) {
          const name = toolMatch[1];
          let args: Record<string, unknown> = {};
          try {
            args = JSON.parse(toolMatch[2] || "{}");
          } catch {
            args = {};
          }
          const def = toolMap[name];
          let result: unknown;
          if (def.kind === "callable") {
            // User callable function: run the saved sub-flow via `callFlow` and
            // feed its outputs back as the tool observation.
            if (!input.callFlow) {
              result = { error: "callFlow unavailable for callable" };
            } else {
              const r = await input.callFlow({ id: def.subFlow, inputs: args });
              result = r.all;
            }
          } else {
            result = input.toolRunner ? await input.toolRunner(name, args) : {};
          }
          sessionTurns.push({ role: "assistant", content: text });
          sessionTurns.push({ role: "tool", content: `${name} result: ${JSON.stringify(result)}` });
          continue;
        }

        const answerMatch = text.match(ANSWER_RE);
        finalText = answerMatch ? answerMatch[1].trim() : text;
        sessionTurns.push({ role: "assistant", content: finalText });
        break;
      }

      if (key && memory) {
        await memory.append(key, sessionTurns.filter((t) => t.role !== "tool"));
      }

      return { text: finalText, fallback: false };
    });
  };
};
