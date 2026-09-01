import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field } from "./util";

/** The model-call egress boundary (spec §5.6). Wired to the AI worker later. */
export interface AiAdapter {
  generate(params: {
    provider: string;
    model: string;
    prompt: string;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<{ text: string; usage?: { inputTokens?: number; outputTokens?: number } }>;
}

/**
 * AI executor (understand / generate / reason). Provider/model is
 * schema-driven (defaults Workers AI). Resolves to the bound adapter, or a
 * graceful fallback so the pipeline runs before the AI worker is wired.
 */
export const aiExecutor = (adapter: AiAdapter | undefined): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config, step) => {
      const operation = field<string>(config, "operation", "generate");
      const provider = field<string>(config, "provider", "workers-ai");
      const model = field<string>(config, "model", "");
      const prompt = field<string>(config, "prompt", "");
      const temperature = field<number>(config, "temperature", 0.7);

      if (!adapter) {
        throw new Error(`AI adapter not configured — bind the AI resource (or gateway) before using the ${operation} operation`);
      }
      if (!model) {
        throw new Error(`AI block requires a model — pick one in the inspector (e.g. @cf/meta/llama-3.2-3b-instruct)`);
      }
      const out = await step(`ai:${operation}`, () =>
        adapter.generate({ provider, model, prompt, temperature, signal: input.signal }),
      );
      return { operation, provider, model, ...out };
    });
  };
};
