/**
 * Scrub model text before it reaches TTS. Models decorate answers with markdown
 * (`**bold**`, `__…__`, backtick code) and sometimes leak native `<|tool_call|>`
 * markers — all of which would otherwise be read aloud ("star star"). The SDK's
 * own SentenceChunker splits the pipeline stream into spoken sentences, so no
 * additional flushing/buffering is needed here.
 */
export function stripSpeechGlyphs(text: string): string {
  return stripModelNames(text)
    .replace(/<\|?tool_call\|?>\s*call[\s\S]*?<\|?tool_call\|?>/gi, "")
    .replace(/<\|?tool_call\|?>/gi, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/(^|\s)__(.+?)__(\s|$)/g, "$1$2$3")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s*(?:#{1,6}\s*|[>\-*]\s+)/gm, "")
    .replace(/\*\s*/g, "")
    // Emoji and decorative glyphs are printed, not spoken — a ✔ or ✨ turns
    // into a garbled "check" in TTS. Drop every pictograph so narration stays
    // plain prose (scripts above, \p{Extended_Pictographic} only covers glyphs
    // whose sole job is decoration; letters/digits are untouched).
    .replace(/\p{Extended_Pictographic}/gu, "")
    // Numbered lists read aloud as "dot one, dot two" and stray bullet glyphs
    // as dead air. Flatten them to bare prose the same way header/dash bullets
    // are already stripped.
    .replace(/^\s*(?:[•‣◦▪●○º]|\d+[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Common spoken names for the Workers AI model ids the builder actually uses,
 *  so narration never makes TTS read `@cf/meta/llama-3.3-70b-instruct-fp8-fast`
 *  aloud character-by-character. */
const MODEL_NAME_OVERRIDES: Record<string, string> = {
  "llama-3.1-8b-instruct": "Llama 3.1 8B",
  "llama-3.2-1b-instruct": "Llama 3.2 1B",
  "llama-3.2-3b-instruct": "Llama 3.2 3B",
  "llama-3.2-11b-vision-instruct": "Llama 3.2 11B Vision",
  "llama-3.3-70b-instruct-fp8-fast": "Llama 3.3 70B",
  "llama-3.8b": "Llama 3.8B",
  "llama-4-scout-17b-16e-instruct": "Llama 4 Scout",
  "llama-4-maverick-17b-128e-instruct": "Llama 4 Maverick",
  "m2-14b": "Meta M2 14B",
  "qwen3-30b-a3b-fp8": "Qwen3 30B",
  "qwen2.5-coder-32b-instruct": "Qwen2.5 Coder 32B",
  "qwen2.5-vl-7b-instruct": "Qwen2.5 VL 7B",
  "qwen2.5-coder-7b-instruct": "Qwen2.5 Coder 7B",
  "gemma-4-26b-a4b-it": "Gemma 4 26B",
  "gpt-oss-20b": "GPT-OSS 20B",
  "gpt-oss-120b": "GPT-OSS 120B",
  "kimi-k2.6": "Kimi K2.6",
  "kimi-k2-0905-vision": "Kimi K2 Vision",
  "deepseek-v3": "DeepSeek V3",
  "deepseek-r1-distill-qwen-32b": "DeepSeek R1 32B",
  "mistral-7b-instruct-v0.1": "Mistral 7B",
  "hermes-2-pro-mistral-7b": "Hermes 2 Pro 7B",
  "sherpa-audiosense-v0.3": "Sherpa AudioSense",
  "flux-1-schnell": "FLUX.1 Schnell",
  "flux-2-dev": "FLUX.2 Dev",
  "flux-2-klein-4b": "FLUX.2 Klein 4B",
  "flux-2-klein-9b": "FLUX.2 Klein 9B",
  "stable-diffusion-xl-base-1.0": "Stable Diffusion XL",
  "deepgram-whisper-large-v3-turbo": "Whisper",
  "aura-2-en": "Aura",
  "voice-gen-large-en": "VoiceGen",
};

/** Replace a spoken narrative's raw Workers AI model ids (`@cf/<vendor>/<model>`)
 *  with their common names. Known models use the table; anything unknown falls
 *  back to a best-effort parse (family + version + parameter size). */
export function stripModelNames(text: string): string {
  return text.replace(/@cf\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9._-]+)/g, (_m, vendor: string, path: string) => {
    const name = path.toLowerCase();
    const known = MODEL_NAME_OVERRIDES[name];
    if (known) return known;
    const tokens = name.split(/[-_]/);
    const family: string[] = [];
    let version = "";
    let size = "";
    for (const t of tokens) {
      if (!version && /^\d[\d.]*$/.test(t)) {
        version = t;
        continue;
      }
      const s = t.match(/^(\d{1,4})(?:x\d{1,4})?b$/i);
      if (s) {
        size = `${s[1]}B`;
        continue;
      }
      if (/^(instruct|it|base|fp8|fast|safe|nax|a\d+)$/i.test(t)) continue;
      family.push(t);
    }
    const fam =
      family.length > 0
        ? family.map((f, i) => (i === 0 ? f.charAt(0).toUpperCase() + f.slice(1) : f)).join(" ")
        : vendor.charAt(0).toUpperCase() + vendor.slice(1);
    return [fam, version, size].filter(Boolean).join(" ");
  });
}