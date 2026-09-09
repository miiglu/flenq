import { describe, expect, it } from "vitest";
import { stripSpeechGlyphs, stripModelNames } from "../src/durable/speech-flush";

describe("stripSpeechGlyphs", () => {
  it("removes markdown bold/emphasis markers TTS would read aloud", () => {
    expect(stripSpeechGlyphs("I added the **Transaction Webhook** block.")).toBe("I added the Transaction Webhook block.");
    expect(stripSpeechGlyphs("__Done__ already.")).toBe("Done already.");
  });

  it("drops stray native <|tool_call|> call blocks before they reach TTS", () => {
    expect(stripSpeechGlyphs("<|tool_call|>call:browser {action:\"goto\"}<tool_call|> Let me look.")).toBe("Let me look.");
    expect(stripSpeechGlyphs("Just <|tool_call|> a dangling marker")).toBe("Just a dangling marker");
  });

  it("strips code spans, headers and bullet prefixes", () => {
    expect(stripSpeechGlyphs("The block uses `fetch(url)` and returns JSON.")).toBe("The block uses fetch(url) and returns JSON.");
    expect(stripSpeechGlyphs("## Summary\n- First\n- Second")).toBe("Summary First Second");
    expect(stripSpeechGlyphs("> a quoted note.")).toBe("a quoted note.");
  });

  it("collapses runs of whitespace left behind by the strip", () => {
    expect(stripSpeechGlyphs("Add the  webhook **now**.")).toBe("Add the webhook now.");
  });

  it("flattens numbered lists so TTS never reads 'dot one'", () => {
    expect(stripSpeechGlyphs("1. First\n2. Then\n3. Finally")).toBe("First Then Finally");
  });

  it("drops stray bullet glyphs that are not prose", () => {
    expect(stripSpeechGlyphs("• First")).toBe("First");
    expect(stripSpeechGlyphs("▪ First")).toBe("First");
  });

  it("strips decorative emojis from narration", () => {
    expect(stripSpeechGlyphs("Done! ✅")).toBe("Done!");
    expect(stripSpeechGlyphs("I added ✨ the webhook block.")).toBe("I added the webhook block.");
  });
});

describe("stripModelNames", () => {
  it("speaks known Workers AI ids as their common names, not char-by-char", () => {
    expect(
      stripModelNames("assign a model like @cf/meta/llama-3.3-70b-instruct-fp8-fast or @cf/qwen/qwen3-30b-a3b-fp8"),
    ).toBe("assign a model like Llama 3.3 70B or Qwen3 30B");
    expect(stripModelNames("on @cf/openai/gpt-oss-120b")).toBe("on GPT-OSS 120B");
    expect(stripModelNames("@cf/moonshotai/kimi-k2.6")).toBe("Kimi K2.6");
    expect(stripModelNames("@cf/google/gemma-4-26b-a4b-it")).toBe("Gemma 4 26B");
  });

  it("falls back to a readable parse for unknown ids", () => {
    expect(stripModelNames("@cf/meta/llama-3.1-8b-instruct-fp8-fast")).toBe("Llama 3.1 8B");
    expect(stripModelNames("@cf/deepseek/deepseek-r1-distill-qwen-32b")).toBe("DeepSeek R1 32B");
    expect(stripModelNames("@cf/bigcode/starcoder2-15b-instruct")).toBe("Starcoder2 15B");
  });
});