/**
 * Browser adapter backed by Stagehand on Cloudflare Browser Run (spec §5.5).
 *
 * Stagehand (v2.5, Playwright-based) is the agentic layer Flenq chose for the
 * native Browser block: it drives a Browser Run CDP session on the locked
 * Cloudflare stack (no third-party browser token), with AI extraction through
 * Workers AI. The adapter keeps the engine's BrowserAdapter surface
 * (`navigate` / `extract`) while delegating to Stagehand's page + AI primitives.
 */
import { Stagehand } from "@browserbasehq/stagehand";
import { endpointURLString } from "@cloudflare/playwright";
import type { BrowserAdapter, MediaAdapter } from "@flenq/engine";
import type { Env } from "../env";
import { WorkersAiClient } from "./workersAiClient";

export interface StagehandAdapterOptions {
  gatewayId?: string;
  verbose?: 0 | 1 | 2;
}

/** A Stagehand page across one adapter lifetime (one browser node per agent turn). */
class StagehandSession {
  stagehand?: Stagehand;
  private cdpUrl: string;
  private ai: Ai;
  private gatewayId?: string;

  constructor(env: Pick<Env, "AI" | "BROWSER">, gatewayId?: string) {
    this.cdpUrl = endpointURLString(env.BROWSER);
    this.ai = env.AI;
    this.gatewayId = gatewayId;
  }

  async ensure(): Promise<Stagehand> {
    if (this.stagehand) return this.stagehand;
    const stagehand = new Stagehand({
      env: "LOCAL",
      localBrowserLaunchOptions: { cdpUrl: this.cdpUrl },
      llmClient: new WorkersAiClient(this.ai, {
        gateway: this.gatewayId ? { id: this.gatewayId } : undefined,
      }),
      verbose: 0,
    });
    await stagehand.init();
    this.stagehand = stagehand;
    return stagehand;
  }

  async close(): Promise<void> {
    await this.stagehand?.close();
    this.stagehand = undefined;
  }
}

export function stagehandBrowserAdapter(
  env: Pick<Env, "AI" | "BROWSER">,
  options: StagehandAdapterOptions & { media?: MediaAdapter } = {},
): BrowserAdapter {
  const session = new StagehandSession(env, options.gatewayId);
  const media = options.media;

  return {
    async navigate({ url }) {
      const stagehand = await session.ensure();
      await stagehand.page.goto(url);
      return { ok: true };
    },
    async extract({ url, prompt }) {
      const stagehand = await session.ensure();
      await stagehand.page.goto(url);
      const instruction = prompt ?? "Extract the key content of this page";
      const { extraction } = await stagehand.page.extract({ instruction });
      return { data: extraction };
    },
    async screenshot({ url, saveToStorage, fileName, signal }) {
      const stagehand = await session.ensure();
      await Promise.race([
        stagehand.page.goto(url),
        new Promise((_, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
      ]);
      const buf = await stagehand.page.screenshot({ fullPage: true });
      const data = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      const contentType = "image/png";

      if (!saveToStorage || !media) {
        return { data, contentType };
      }
      const out = await media.put({
        key: fileName ?? `screenshot-${Date.now()}`,
        data,
        contentType,
      });
      return { data, contentType, url: out.url, key: out.key };
    },
  };
}
