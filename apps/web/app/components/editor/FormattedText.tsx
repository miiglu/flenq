import type { ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";

/**
 * AI chat text renderer built on `react-markdown` (full CommonMark/GFM).
 * `react-markdown` renders to React elements — no dangerouslySetInnerHTML, so
 * AI output (which may contain raw HTML/script) is never executed. Styled to
 * match the Carbon surface the chat sits on.
 */

const components: Components = {
  p({ children }) {
    return <p style={{ margin: "0.25em 0" }}>{children}</p>;
  },
  strong({ children }) {
    return <strong style={{ fontWeight: 600 }}>{children}</strong>;
  },
  em({ children }) {
    return <em>{children}</em>;
  },
  h1({ children }) {
    return <h4 style={{ fontWeight: 600, margin: "0.5em 0 0.25em" }}>{children}</h4>;
  },
  h2({ children }) {
    return <h5 style={{ fontWeight: 600, margin: "0.5em 0 0.25em" }}>{children}</h5>;
  },
  h3({ children }) {
    return <h6 style={{ fontWeight: 600, margin: "0.5em 0 0.25em" }}>{children}</h6>;
  },
  ul({ children }) {
    return <ul style={{ margin: "0.25em 0", paddingLeft: "1.2em" }}>{children}</ul>;
  },
  ol({ children }) {
    return <ol style={{ margin: "0.25em 0", paddingLeft: "1.2em" }}>{children}</ol>;
  },
  li({ children }) {
    return <li style={{ marginBottom: "0.15em" }}>{children}</li>;
  },
  a({ children, href }) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: "var(--cds-link-primary)", textDecoration: "underline", wordBreak: "break-all" }}>
        {children}
      </a>
    );
  },
  // AI text is never trusted with `<img>`: browsers would auto-fetch whatever
  // URL the model pasted (screenshots it never persisted → the classic broken
  // image, plus a remote-tracking vector). Real attachments arrive through the
  // media channel (media cards); markdown `![...]()` is downgraded to a link.
  img({ src, alt }) {
    return (
      <a href={src} target="_blank" rel="noopener noreferrer" style={{ color: "var(--cds-link-primary)", textDecoration: "underline", wordBreak: "break-all" }}>
        {alt || src}
      </a>
    );
  },
  code({ children, className }) {
    const isBlock = /language-/.test(className ?? "");
    if (isBlock) {
      return (
        <code style={{ display: "inline", fontSize: "0.84em" }}>{children}</code>
      );
    }
    return (
      <code
        style={{
          background: "var(--cds-layer-02)",
          color: "var(--cds-text-primary)",
          padding: "0 0.3em",
          borderRadius: 4,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          fontSize: "0.84em",
        }}
      >
        {children}
      </code>
    );
  },
  pre({ children }: { children?: ReactNode }) {
    return (
      <pre
        style={{
          background: "var(--cds-layer-02)",
          border: "1px solid var(--cds-border-subtle-01)",
          borderRadius: 8,
          padding: "0.6em 0.75em",
          overflowX: "auto",
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          fontSize: "0.82em",
          lineHeight: 1.45,
          whiteSpace: "pre",
        }}
      >
        {children}
      </pre>
    );
  },
  blockquote({ children }) {
    return (
      <blockquote
        style={{
          margin: "0.4em 0",
          paddingLeft: "0.75em",
          borderLeft: "3px solid var(--cds-border-strong-01)",
          color: "var(--cds-text-secondary)",
        }}
      >
        {children}
      </blockquote>
    );
  },
  table({ children }) {
    return (
      <table style={{ borderCollapse: "collapse", margin: "0.4em 0", width: "100%" }}>{children}</table>
    );
  },
  th({ children }) {
    return (
      <th style={{ border: "1px solid var(--cds-border-subtle-01)", padding: "0.35em 0.5em", fontWeight: 600, textAlign: "left", background: "var(--cds-layer-02)" }}>{children}</th>
    );
  },
  td({ children }) {
    return <td style={{ border: "1px solid var(--cds-border-subtle-01)", padding: "0.35em 0.5em" }}>{children}</td>;
  },
};

export function FormattedText({ text }: { text: string }) {
  return (
    <div style={{ wordBreak: "break-word" }}>
      <ReactMarkdown components={components}>{text}</ReactMarkdown>
    </div>
  );
}
