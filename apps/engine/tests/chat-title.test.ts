import { describe, it, expect, vi } from "vitest";
import { CHAT_TITLE_MODEL, generateChatTitle, titleExcerpt } from "../src/chat-title";

describe("chat-title (spec §4.3)", () => {
  it("titleExcerpt compacts the first user+assistant exchange", () => {
    expect(
      titleExcerpt([
        { role: "system", text: "instructions" },
        { role: "user", text: "Track my order please" },
        { role: "assistant", text: "Sure! What's the id?" },
        { role: "user", text: "ABC-123" },
      ]),
    ).toBe("user: Track my order please\nassistant: Sure! What's the id?");
  });

  it("titleExcerpt returns empty for no usable exchange", () => {
    expect(titleExcerpt([{ role: "user", text: "   " }])).toBe("");
    expect(titleExcerpt([])).toBe("");
  });

  it("returns null without an AI binding or empty excerpt", async () => {
    expect(await generateChatTitle({}, "hello")).toBeNull();
    expect(await generateChatTitle({ AI: {} as never }, "  ")).toBeNull();
  });

  it("calls the fast Workers AI model and returns the cleaned headline", async () => {
    const run = vi.fn().mockResolvedValue({ response: "  track my order\n " });
    const title = await generateChatTitle({ AI: { run } as never }, "user: Track my order please");
    expect(title).toBe("track my order");
    expect(run).toHaveBeenCalledWith(
      CHAT_TITLE_MODEL,
      expect.objectContaining({ temperature: 0, max_tokens: 32 }),
      {},
    );
  });

  it("returns null when Workers AI fails", async () => {
    const run = vi.fn().mockRejectedValue(new Error("ai down"));
    expect(await generateChatTitle({ AI: { run } as never }, "hi")).toBeNull();
  });
});