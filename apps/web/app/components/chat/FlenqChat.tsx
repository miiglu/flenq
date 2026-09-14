import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type RefObject } from "react";
import { FormattedText } from "~/components/editor/FormattedText";
import type { ChatMessage, ToolCard as ToolCardData } from "~/lib/chatRuntime";
import type { ChatMode } from "./theme";
import { IconArrowDown, IconSend, IconStop } from "./icons";
import { MessageBubble } from "./MessageBubble";
import { Avatar, FlenqMark, Spinner, type ChatBrand } from "./primitives";
import { ReasoningCard } from "./ReasoningCard";
import { ToolCard } from "./ToolCard";

/**
 * FlenqChat — the white-label chat thread. Presentational: given messages + run
 * state it renders the conversation; it owns no identity/WS/list, so the same
 * component powers the full page and (later) the embed widget. Theming is the
 * `--chat-*` vars set by `chatVars`; no Carbon styling leaks in here.
 *
 * Layout: a brand-new chat is a TRUE empty state — nothing but the theme bg, a
 * centered welcome ("Welcome Back" under the Flenq mark) and the composer at
 * center, no panel, no fake assistant greeting. The first message swaps the
 * layout to the standard thread + pinned bottom composer.
 */

export type FlenqChatProps = {
  brand?: ChatBrand;
  suggestedPrompts: string[];
  messages: ChatMessage[];
  live: { id: string; text: string } | null;
  thinking: boolean;
  reasoning: string;
  tools: ToolCardData[];
  running: boolean;
  cancelling: boolean;
  sending: boolean;
  inputDisabled: boolean;
  placeholder: string;
  error: string | null;
  onSend: (text: string) => void;
  onStop: () => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  mode: ChatMode;
};

type ComposerProps = {
  inputDisabled: boolean;
  canSend: boolean;
  cancelling: boolean;
  running: boolean;
  sending: boolean;
  placeholder: string;
  onSend: (text: string) => void;
  onStop: () => void;
  variant?: "bottom" | "center";
};

function EmptyState({ brand, suggestedPrompts, disabled, placeholder, onSend, inputDisabled }: { brand?: ChatBrand; suggestedPrompts: string[]; disabled: boolean; placeholder: string; onSend: (text: string) => void; inputDisabled: boolean }) {
  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", gap: "1.75rem", padding: "2.5rem 1rem" }}>
      <FlenqMark size={56} />
      <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
        <div style={{ fontWeight: 800, fontSize: "1.5rem", letterSpacing: "-0.01em", color: "var(--chat-text)" }}>Welcome Back</div>
        <div style={{ fontSize: "0.8rem", color: "var(--chat-muted)" }}>Pick up where you left off, or start something new.</div>
      </div>
      {suggestedPrompts.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", justifyContent: "center", maxWidth: 560 }}>
          {suggestedPrompts.map((p, i) => (
            <button
              key={i}
              type="button"
              disabled={disabled}
              onClick={() => onSend(p)}
              style={{
                padding: "0.5rem 0.9rem",
                borderRadius: 999,
                border: "1px solid var(--chat-border)",
                background: "transparent",
                color: "var(--chat-text)",
                fontSize: "0.8rem",
                cursor: disabled ? "default" : "pointer",
                opacity: disabled ? 0.6 : 1,
                transition: "border-color 0.15s ease, background 0.15s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = "var(--chat-primary)";
                e.currentTarget.style.background = "var(--chat-primary-soft)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = "var(--chat-border)";
                e.currentTarget.style.background = "transparent";
              }}
            >
              {p}
            </button>
          ))}
        </div>
      )}
      <div style={{ width: "100%", maxWidth: 680 }}>
        <Composer variant="center" inputDisabled={inputDisabled} canSend={true} cancelling={false} running={false} sending={false} placeholder={placeholder} onSend={onSend} onStop={() => {}} />
      </div>
    </div>
  );
}

function Composer({ inputDisabled, canSend, cancelling, running, sending, placeholder, onSend, onStop, variant = "bottom" }: ComposerProps) {
  const [input, setInput] = useState("");
  const enabled = canSend && !inputDisabled && !cancelling;
  const submit = useCallback(
    (value: string) => {
      const v = value.trim();
      if (!v || !canSend || inputDisabled) return;
      setInput("");
      onSend(v);
    },
    [canSend, inputDisabled, onSend],
  );
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit(input);
    }
  };
  if (variant === "center") {
    return (
      <div style={{ padding: "0 0 0.25rem", display: "flex", flexDirection: "column", gap: "0.45rem", alignItems: "center" }}>
        <div
          style={{
            width: "100%",
            display: "flex",
            alignItems: "flex-end",
            gap: "0.5rem",
            borderRadius: 999,
            border: "1px solid var(--chat-border)",
            background: "transparent",
            padding: "0.5rem 0.5rem 0.5rem 1rem",
            transition: "border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease",
            boxShadow: "0 4px 18px -10px rgba(0,0,0,0.24)",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = "color-mix(in srgb, var(--chat-surface) 65%, transparent)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "transparent";
          }}
          onFocus={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            e.currentTarget.style.borderColor = "var(--chat-primary)";
          }}
          onBlur={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            e.currentTarget.style.borderColor = "var(--chat-border)";
          }}
        >
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            disabled={inputDisabled}
            placeholder={placeholder}
            aria-label="Message"
            style={{
              flex: 1,
              minWidth: 0,
              border: "none",
              outline: "none",
              background: "transparent",
              color: "var(--chat-text)",
              fontSize: "0.9rem",
              padding: "0.5rem 0",
              resize: "none",
              overflow: "hidden",
              fontFamily: "inherit",
            }}
          />
          <button type="button" aria-label="Send" title="Send" onClick={() => enabled && submit(input)} disabled={!enabled || sending} style={roundBtn(enabled ? "var(--chat-primary)" : "var(--chat-border)", enabled ? "var(--chat-primary-contrast)" : "var(--chat-muted)", !enabled)}>
            {sending ? <Spinner size={15} /> : <IconSend size={15} />}
          </button>
        </div>
        <div style={{ fontSize: "0.68rem", color: "var(--chat-muted)" }}>Enter to send · Shift+Enter for a new line</div>
      </div>
    );
  }
  return (
    <div style={{ position: "sticky", bottom: 0, zIndex: 5, padding: "0.75rem 1rem 1rem", borderTop: "1px solid var(--chat-border)", background: "var(--chat-surface)" }}>
      <div style={{ display: "flex", alignItems: "flex-end", gap: "0.5rem", borderRadius: 999, border: `1px solid ${enabled ? "var(--chat-primary)" : "var(--chat-border)"}`, background: "var(--chat-bg)", padding: "0.4rem 0.4rem 0.4rem 0.9rem", transition: "border-color 0.15s ease" }}>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          disabled={inputDisabled}
          placeholder={placeholder}
          aria-label="Message"
          style={{
            flex: 1,
            minWidth: 0,
            border: "none",
            outline: "none",
            background: "transparent",
            color: "var(--chat-text)",
            fontSize: "0.875rem",
            padding: "0.45rem 0",
            resize: "none",
            overflow: "hidden",
            fontFamily: "inherit",
          }}
        />
        {!running && !cancelling ? (
          <button type="button" aria-label="Send" title="Send" onClick={() => enabled && submit(input)} disabled={!enabled || sending} style={roundBtn(enabled ? "var(--chat-primary)" : "var(--chat-border)", enabled ? "var(--chat-primary-contrast)" : "var(--chat-muted)", !enabled)}>
            {sending ? <Spinner size={15} /> : <IconSend size={15} />}
          </button>
        ) : (
          <button type="button" aria-label={cancelling ? "Stopping…" : "Stop current run"} title={cancelling ? "Stopping…" : "Stop current run"} onClick={() => !cancelling && onStop()} disabled={cancelling} style={roundBtn(cancelling ? "var(--chat-bg)" : "#c0392b", cancelling ? "var(--chat-muted)" : "#fff", cancelling)}>
            {cancelling ? <Spinner size={15} /> : <IconStop size={15} />}
          </button>
        )}
      </div>
      <div style={{ fontSize: "0.68rem", color: "var(--chat-muted)", padding: "0.4rem 0.1rem 0", display: "flex", justifyContent: "space-between" }}>
        <span>Enter to send · Shift+Enter for a new line</span>
      </div>
    </div>
  );
}

function roundBtn(bg: string, fg: string, disabled: boolean): React.CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 34,
    height: 34,
    flexShrink: 0,
    borderRadius: "50%",
    border: "none",
    background: bg,
    color: fg,
    cursor: disabled ? "default" : "pointer",
    boxShadow: bg === "var(--chat-primary)" ? "0 1px 4px rgba(0,0,0,0.15)" : "none",
  };
}

export function FlenqChat(props: FlenqChatProps) {
  const { brand, suggestedPrompts, messages, live, thinking, reasoning, tools, running, cancelling, sending, inputDisabled, placeholder, error, onSend, onStop, scrollRef, mode } = props;
  const hasAssistant = messages.some((m) => m.role === "assistant");
  const reasoningActive = thinking || (reasoning.length > 0 && !hasAssistant);
  const isEmpty = messages.length === 0 && !live && !thinking && reasoning.length === 0 && tools.length === 0;

  // Floating Carbon-style "scroll to bottom": the thread scrolls with the page,
  // so a fixed button appears once the user scrolls up from the end and drops
  // them back down. Hidden while empty and while already at the bottom.
  const [showDown, setShowDown] = useState(false);
  useEffect(() => {
    const onScroll = () => {
      const doc = document.documentElement;
      const fromBottom = doc.scrollHeight - window.innerHeight - window.scrollY;
      setShowDown(fromBottom > 240);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // One timeline: tool cards render exactly where they were CALLED (between the
  // prompt and the streaming answer), not clustered after all messages. Each
  // item carries an `at` timestamp from the engine frame (live) or the DO
  // history replay; ties break by insertion order so the merge stays stable.
  const timeline = useMemo(() => {
    type Item =
      | { key: string; at: number; ordinal: number; kind: "message"; ref: ChatMessage }
      | { key: string; at: number; ordinal: number; kind: "tool"; ref: ToolCardData };
    const items: Item[] = [
      ...messages.map((m, i) => ({ key: `m-${m.id}`, at: m.at ? Date.parse(m.at) || 0 : 0, ordinal: i, kind: "message" as const, ref: m })),
      ...tools.map((t, i) => ({ key: `t-${t.id}`, at: t.at ? Date.parse(t.at) || 0 : 0, ordinal: 1_000_000 + i, kind: "tool" as const, ref: t })),
    ];
    items.sort((a, b) => a.at - b.at || a.ordinal - b.ordinal);
    return items;
  }, [messages, tools]);

  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
        colorScheme: mode,
      }}
    >
      {isEmpty ? (
        <EmptyState brand={brand} suggestedPrompts={suggestedPrompts} disabled={inputDisabled} placeholder={placeholder} onSend={onSend} inputDisabled={inputDisabled} />
      ) : (
        <>
          <div ref={scrollRef} style={{ flex: "1 0 auto", padding: "1.25rem 1rem", display: "flex", flexDirection: "column", gap: "0.7rem" }}>
            {timeline.map((item) => (item.kind === "message" ? <MessageBubble key={item.key} message={item.ref} /> : <ToolCard key={item.key} card={item.ref} />))}
            {reasoning.length > 0 && <ReasoningCard reasoning={reasoning} active={reasoningActive} />}
            {live && (
              <div key="live" style={{ display: "flex", gap: "0.6rem", alignItems: "flex-start", alignSelf: "flex-start", maxWidth: "92%" }}>
                <Avatar brand={brand} />
                <div style={{ color: "var(--chat-text)", fontSize: "0.875rem", lineHeight: 1.5, wordBreak: "break-word", whiteSpace: "pre-wrap" }}>
                  <FormattedText text={live.text} />
                  {!cancelling && <span className="chat-caret" />}
                </div>
              </div>
            )}
            {thinking && !live && (
              <div key="thinking" style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: "0.6rem", color: "var(--chat-muted)", fontSize: "0.875rem", padding: "0.1rem 0 0.2rem" }}>
                <Avatar brand={brand} />
                <Spinner />
                <span>Thinking…</span>
              </div>
            )}
          </div>

          {error && <div style={{ padding: "0 1rem 0.25rem", fontSize: "0.75rem", color: "#c0392b" }}>{error}</div>}

          <Composer variant="bottom" inputDisabled={inputDisabled} canSend={true} cancelling={cancelling} running={running} sending={sending} placeholder={placeholder} onSend={onSend} onStop={onStop} />

            {showDown && (
              <button
                type="button"
                aria-label="Scroll to bottom"
                title="Scroll to bottom"
                onClick={() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" })}
                style={{
                  position: "fixed",
                  right: "1.25rem",
                  bottom: "5.5rem",
                  zIndex: 30,
                  width: 40,
                  height: 40,
                  borderRadius: "50%",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  border: "1px solid var(--chat-border)",
                  background: "var(--chat-surface)",
                  color: "var(--chat-text)",
                  cursor: "pointer",
                  boxShadow: "0 6px 18px -8px rgba(0,0,0,0.45)",
                  transition: "background 0.15s ease, border-color 0.15s ease",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--chat-primary)";
                  e.currentTarget.style.borderColor = "var(--chat-primary)";
                  e.currentTarget.style.color = "var(--chat-primary-contrast)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "var(--chat-surface)";
                  e.currentTarget.style.borderColor = "var(--chat-border)";
                  e.currentTarget.style.color = "var(--chat-text)";
                }}
              >
                <IconArrowDown size={18} />
              </button>
            )}
        </>
      )}
    </div>
  );
}