/** Did the user explicitly authorize creating a BRAND-NEW flow? `create_flow`
 *  may only replace an already-open flow when they asked for one in so many
 *  words — otherwise a weak model re-running its successful "create flow"
 *  script on a fresh turn would wipe the canvas with a throwaway flow. Blank
 *  sessions stay ungated: with nothing open, creating is always the point. */
export function wantsNewFlow(text: unknown): boolean {
  const lower = String(text ?? "").toLowerCase();
  if (!lower) return false;
  // "create/make/build a new flow", "start a separate flow", "new canvas",
  // "start over", "from scratch", "wipe it and start fresh"…
  return /(?:\b(?:create|make|build|start|open|begin|set\s*up|plan|design)\b[^.!?\n]{0,40}\b(?:new|another|fresh|separate|different|second|brand\s*new)\b[^.!?\n]{0,25}\b(?:flow|canvas|automation|workflow)\b)|(?:\b(?:new|another|fresh)\b\s+(?:flow|canvas|automation|workflow)\b)|(?:\b(?:start\s+over|start\s+fresh|fresh\s+start|from\s+scratch|restart|starting\s+fresh|wipe\s+it\b)\b)/.test(
    lower,
  );
}