/**
 * Client-side WebSocket heartbeat for the chat DO (ChatPanel + LiveViewOverlay).
 *
 * Cloudflare's edge closes a live connection when no data flows in either
 * direction for ~100s, and a browser WebSocket cannot emit raw ping frames —
 * so the client sends an application-level text `"ping"` every 30s. The DO
 * answers `"pong"` via `setWebSocketAutoResponse` without waking it, keeping
 * the connection (and its hibernated sockets) alive across long agent turns.
 */
export function startHeartbeat(ws: WebSocket | null): () => void {
  if (typeof window === "undefined") return () => {};
  const id = window.setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send("ping");
      } catch {
        // socket is going away; the close handler owns cleanup
      }
    }
  }, 30_000);
  return () => window.clearInterval(id);
}