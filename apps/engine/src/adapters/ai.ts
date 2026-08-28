/**
 * AI adapter bound to Workers AI (spec §5.6). OpenAI-compatible text generation
 * via the `AI` binding. When `gatewayId` is set the request is routed through
 * AI Gateway (dashboard-provisioned) for caching, logging, and rate limits.
 */
import type { AiAdapter } from "@flenq/engine";

export function workersAiAdapter(
  ai: Ai,
  gatewayId?: string,
  options: { cacheTtl?: number; skipCache?: boolean } = {},
): AiAdapter {
  return {
    async generate({ model, prompt, temperature, signal }) {
      if (!model) throw new Error("AI block requires a model");
      const result = (await ai.run(model as string, {
        prompt,
        temperature: temperature ?? 0.7,
      }, {
        ...(gatewayId ? { gateway: { id: gatewayId, cacheTtl: options.cacheTtl, skipCache: options.skipCache } } : {}),
        ...(signal ? { signal } : {}),
      })) as { response?: string | string[]; text?: string; usage?: unknown };

      return {
        text: normalizeText(result.response ?? result.text),
        usage: (result.usage ?? {}) as { inputTokens?: number; outputTokens?: number },
      };
    },
  };
}

function normalizeText(v: string | string[] | undefined): string {
  if (Array.isArray(v)) return v.join("");
  return v ?? "";
}
