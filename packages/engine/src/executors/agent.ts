import type { Executor, ExecutorInput, NodeOutput } from "../types";
import { runExecutor, field } from "./util";
import type { AiAdapter } from "./ai";
import type { MemoryStore, MemoryTurn } from "../memory";
import { resolveMemoryScope } from "../memory";

interface ToolDef {
  kind: "block" | "callable";
  subFlow?: string;
}

/**
 * Normalizes the tools collection into a name → definition map. A tool is either
 * a built-in block type (string or `{blockType/type/value}`) or a user **callable
 * function** (`{name, subFlow|ref}`) that runs a saved sub-flow via `callFlow`.
 * Callables are distinct from the `custom` block: the model invokes them by name
 * (ReAct `TOOL:`), whereas a custom block is wired onto the canvas.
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
      const name = (o.name ?? o.blockType ?? o.type ?? o.value) as string | undefined;
      if (!name) continue;
      map[name] = subFlow ? { kind: "callable", subFlow } : { kind: "block" };
    }
  }
  return map;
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
      const tools = Object.keys(toolMap);

      if (!adapter) {
        return { text: "", fallback: true };
      }

      const key = memoryKey ? `mem:${memoryKey}` : "";
      const history: MemoryTurn[] = key && memory ? await memory.load(key) : [];

      // Durable semantic recall (Cloudflare Agent Memory). Enriches the prompt with
      // cross-session facts; empty when the binding is absent or finds nothing.
      let recalled = "";
      if (key && memory?.recall) {
        try {
          recalled = await memory.recall(key, userPrompt);
        } catch {
          recalled = "";
        }
      }

      const toolLines = tools.length
        ? `Available tools:\n${tools.map((t) => `- ${t}`).join("\n")}\nTo use one, reply exactly:\nTOOL: <name>\n<json args>`
        : "No tools available. Reply with the answer directly.";
      const systemParts = [
        systemPrompt ? `You are an assistant. ${systemPrompt}` : "You are a helpful assistant.",
        toolLines,
        "When you have the final answer, reply exactly: ANSWER: <answer>",
      ];
      if (recalled) {
        systemParts.push(`## Recalled memory\nUse the following durable facts remembered from past sessions when relevant:\n${recalled}`);
      }
      const system = systemParts.join("\n\n");

      const turns: MemoryTurn[] = [
        ...history,
        { role: "user", content: userPrompt },
      ];

      let finalText = "";
      for (let i = 0; i < maxSteps; i++) {
        const conversation = [
          `<<system>>\n${system}`,
          ...turns.map((t) => `<<${t.role}>>\n${t.content}`),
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
          turns.push({ role: "assistant", content: text });
          turns.push({ role: "tool", content: `${name} result: ${JSON.stringify(result)}` });
          continue;
        }

        const answerMatch = text.match(ANSWER_RE);
        finalText = answerMatch ? answerMatch[1].trim() : text;
        turns.push({ role: "assistant", content: finalText });
        break;
      }

      if (key && memory) {
        await memory.append(key, turns.filter((t) => t.role !== "tool"));
      }

      return { text: finalText, fallback: false };
    });
  };
};
