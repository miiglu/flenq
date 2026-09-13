/* Shared low-level building blocks + helpers for the white-label chat. */

export type ChatBrand = { name?: string; avatarUrl?: string };

/** Brand avatar — config image, or a neutral initials circle in the primary color. */
export function Avatar({ brand, size = 28 }: { brand?: ChatBrand; size?: number }) {
  const url = brand?.avatarUrl;
  const initials = (brand?.name ?? "A").slice(0, 2).toUpperCase();
  return url ? (
    <img src={url} alt={brand?.name ?? "assistant"} width={size} height={size} style={{ borderRadius: "50%", objectFit: "cover", flexShrink: 0 }} />
  ) : (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: "var(--chat-primary-soft)",
        color: "var(--chat-primary)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontWeight: 700,
        fontSize: size * 0.38,
        flexShrink: 0,
      }}
    >
      {initials}
    </div>
  );
}

/** Flenq brand mark — a rounded primary tile with an "F" monogram. Theme-aware:
 *  background follows `--chat-primary`, glyph `--chat-primary-contrast`. */
export function FlenqMark({ size = 40, tileRadius }: { size?: number; tileRadius?: number }) {
  const r = tileRadius ?? size * 0.28;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      role="img"
      aria-label="Flenq"
      style={{ display: "block", flexShrink: 0 }}
    >
      <rect x="0" y="0" width="40" height="40" rx={r} fill="var(--chat-primary)" />
      <g fill="var(--chat-primary-contrast)">
        <rect x="9.4" y="8.6" width="5.4" height="22.8" rx="2.7" />
        <rect x="9.4" y="8.6" width="21.4" height="6.6" rx="2.7" />
        <rect x="9.4" y="16.6" width="13.6" height="6.6" rx="2.7" />
      </g>
    </svg>
  );
}

/** Neutral CSS ring spinner — the one "loading" affordance on the public page. */
export function Spinner({ size = 14 }: { size?: number }) {
  return <span className="chat-spinner" style={{ width: size, height: size }} />;
}

export function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function humanize(name: string): string {
  const known: Record<string, string> = {
    browser: "Browser",
    http_request: "HTTP request",
    web_search: "Web search",
    data_store: "Data store",
  };
  if (known[name]) return known[name];
  return name.replace(/[_-]+/g, " ").replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1));
}

export function formatSize(bytes?: number): string {
  if (bytes === undefined || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}