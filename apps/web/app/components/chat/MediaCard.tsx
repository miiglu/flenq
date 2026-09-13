import { resolveMediaUrl, type ChatMedia } from "~/lib/chatRuntime";
import { IconDownload, IconFile } from "./icons";
import { formatSize } from "./primitives";

/**
 * Media attachment card — image thumbnails open in a new tab; everything else
 * renders as a file chip with size + download. Media URLs are resolved against
 * the engine host (which owns the `/media` proxy).
 */
export function MediaCard({ media }: { media: ChatMedia }) {
  const src = resolveMediaUrl(media.url);
  const isImage = media.kind === "image" || (media.contentType?.startsWith("image/") ?? /\.(png|jpe?g|gif|webp|svg)$/i.test(src));
  if (isImage) {
    return (
      <a
        href={src}
        target="_blank"
        rel="noreferrer"
        title="Open image"
        style={{ maxWidth: 240, borderRadius: 10, overflow: "hidden", border: "1px solid var(--chat-border)", background: "var(--chat-surface)", display: "block", textDecoration: "none" }}
      >
        <img src={src} alt={media.name ?? "attachment"} loading="lazy" style={{ display: "block", width: "100%", maxHeight: 240, objectFit: "cover" }} />
      </a>
    );
  }
  const label = media.name ?? media.key ?? media.url;
  const size = formatSize(media.size);
  return (
    <div style={{ maxWidth: 260, display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.45rem 0.6rem", borderRadius: 8, border: "1px solid var(--chat-border)", background: "var(--chat-surface)" }}>
      <IconFile size={16} />
      <span style={{ flex: 1, minWidth: 0, fontSize: "0.75rem", color: "var(--chat-text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={src}>
        {label}
      </span>
      {size && <span style={{ flexShrink: 0, fontSize: "0.68rem", color: "var(--chat-muted)" }}>{size}</span>}
      <a href={src} download={media.name} title="Download" style={{ display: "inline-flex", flexShrink: 0, color: "var(--chat-muted)" }}>
        <IconDownload size={14} />
      </a>
    </div>
  );
}