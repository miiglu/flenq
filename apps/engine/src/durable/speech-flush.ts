/**
 * Scrub model text before it reaches TTS. Models decorate answers with markdown
 * (`**bold**`, `__…__`, backtick code) and sometimes leak native `<|tool_call|>`
 * markers — all of which would otherwise be read aloud ("star star"). The SDK's
 * own SentenceChunker splits the pipeline stream into spoken sentences, so no
 * additional flushing/buffering is needed here.
 */
export function stripSpeechGlyphs(text: string): string {
  return text
    .replace(/<\|?tool_call\|?>\s*call[\s\S]*?<\|?tool_call\|?>/gi, "")
    .replace(/<\|?tool_call\|?>/gi, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/(^|\s)__(.+?)__(\s|$)/g, "$1$2$3")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s*(?:#{1,6}\s*|[>\-*]\s+)/gm, "")
    .replace(/\*\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}