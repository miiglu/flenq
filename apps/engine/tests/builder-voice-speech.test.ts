import { describe, expect, it } from "vitest";
import { stripSpeechGlyphs } from "../src/durable/speech-flush";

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
});