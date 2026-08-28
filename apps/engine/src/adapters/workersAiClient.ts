/**
 * Workers AI-backed LLMClient for Stagehand (spec §5.5 / §5.6). Mirrors
 * Cloudflare's official example so the Browser block runs fully on Workers AI
 * + Browser Run with no third-party tokens. Uses the bundled zod@3 (Stagehand
 * v2.5 is not compatible with zod v4).
 */
import {
  LLMClient,
  type CreateChatCompletionOptions,
  type LogLine,
} from "@browserbasehq/stagehand";
import zodToJsonSchema from "zod-to-json-schema";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

type WorkersAiOptions = {
  logger?: (line: LogLine) => void;
  gateway?: { id: string; cacheTtl?: number; skipCache?: boolean };
};

export class WorkersAiClient extends LLMClient {
  public type = "workers-ai" as const;
  private binding: Ai;
  private options?: WorkersAiOptions;

  constructor(binding: Ai, options?: WorkersAiOptions) {
    super(MODEL);
    this.binding = binding;
    this.options = options;
  }

  async createChatCompletion<T>({
    options,
  }: CreateChatCompletionOptions): Promise<T> {
    const schema = options.response_model?.schema;
    this.options?.logger?.({ category: "workersai", message: "thinking" });
    const { response } = (await this.binding.run(this.modelName, {
      messages: options.messages,
      tools: options.tools,
      response_format: schema
        ? { type: "json_schema", json_schema: zodToJsonSchema(schema) }
        : undefined,
      temperature: 0,
    }, this.options ? { gateway: this.options.gateway } : {})) as {
      response?: string | string[] | null;
    };
    this.options?.logger?.({ category: "workersai", message: "done" });

    return {
      data: response ?? "",
    } as T;
  }
}
