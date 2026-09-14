import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";
import { chatVars, chatThemeFromConfig, type ChatMode } from "~/components/chat/theme";
import { FlenqChat } from "~/components/chat/FlenqChat";
import { LiveBrowser, type LiveView } from "~/components/chat/LiveBrowser";
import { Sidebar, type SidebarItem } from "~/components/chat/Sidebar";
import { IconMoon, IconSun } from "~/components/chat/icons";
import { createConversation, fetchPublicPage, listConversations, useChatSession, type ConversationView, type PublicPageView } from "~/lib/chatRuntime";
import "~/components/chat/chat.css";

/**
 * Public chat page — `yourapp/chat/<pageId>`. Claude-style conversation app:
 * a collapsible sidebar of threads (AI titles) + the active thread. Anonymous
 * identity is the `flenq_visitor` cookie (server-issued on first contact — no
 * localStorage, spec §4.1). The chat API is same-origin (dev proxy / web Worker
 * forward), so that cookie stays first-party and thread history + "new chat"
 * survive a refresh. The first message of a brand-new thread mints its
 * conversation + deploy instance lazily.
 */
export default function ChatPage() {
  const params = useParams<{ pageId: string }>();
  const pageId = params.pageId ?? "";

  const [config, setConfig] = useState<PublicPageView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationView[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [creatingNew, setCreatingNew] = useState(false);
  // Light/dark (Carbon fit): default follows the OS, then the visitor's choice
  // persists locally for this browser (the public page is per-browser anyway).
  const [mode, setMode] = useState<ChatMode>(() => {
    try {
      const saved = localStorage.getItem("flenq.chat.mode");
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      /* storage may be blocked */
    }
    try {
      return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    } catch {
      return "light";
    }
  });
  const onToggleMode = useCallback(() => {
    setMode((m) => {
      const next: ChatMode = m === "light" ? "dark" : "light";
      try {
        localStorage.setItem("flenq.chat.mode", next);
      } catch {
        /* storage may be blocked */
      }
      return next;
    });
  }, []);

  const theme = useMemo(() => chatThemeFromConfig(config?.config ?? {}), [config]);
  const brand = useMemo(() => ({ name: config?.name ?? undefined, avatarUrl: undefined }), [config]);

  const active = conversations.find((c) => c.id === activeId) ?? null;
  const sessionId = active?.sessionId ?? null;
  const chat = useChatSession(sessionId);
  const scrollRef = chat.scrollRef;

  // Skeleton while the page config loads AND while a thread's history is being
  // pulled from the DO (socket not yet connected + no content yet). A fresh
  // visitor with no active session (sessionId null) skips straight to the empty
  // state once config is in.
  const booting = config === null || (sessionId !== null && !chat.connected && chat.messages.length === 0 && !chat.thinking && !chat.live && chat.tools.length === 0 && !chat.running);

  // Boot: page config + the visitor's thread list (newest first); resume the most
  // recent thread. No auto-minting — a brand-new visitor sees the empty state and
  // the first message creates the conversation lazily.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [page, threads] = await Promise.all([
          fetchPublicPage(pageId),
          listConversations(pageId).catch((e) => {
            console.warn("[chat] listConversations failed", e);
            return [];
          }),
        ]);
        if (cancelled) return;
        setConfig(page);
        if (threads.length) {
          setConversations(threads);
          setActiveId(threads[0].id);
        }
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pageId]);

  // Always mints a brand-new conversation — the "New chat" button must create a
  // fresh thread even when one is already active (ensureConversation below only
  // mints lazily for the first message, when no thread exists yet).
  const mintConversation = useCallback(async (): Promise<{ id: string; sessionId: string } | null> => {
    setCreatingNew(true);
    try {
      const { conversation, sessionId: sid } = await createConversation(pageId);
      // The mint response's `conversation` object may not carry sessionId (older
      // API shape) — attach it so `active.sessionId` is always set and the socket
      // opens for the fresh thread.
      const withSession = { ...conversation, sessionId: sid };
      setConversations((prev) => [withSession, ...prev.filter((c) => c.id !== conversation.id)]);
      setActiveId(conversation.id);
      setPageError(null);
      return { id: conversation.id, sessionId: sid };
    } catch (e) {
      setPageError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setCreatingNew(false);
    }
  }, [pageId]);

  const ensureConversation = useCallback(async (): Promise<{ id: string; sessionId: string } | null> => {
    if (active) return { id: active.id, sessionId: active.sessionId };
    return mintConversation();
  }, [active, mintConversation]);

  const onSend = useCallback(
    (text: string) => {
      if (active) {
        chat.send(text);
        return;
      }
      void ensureConversation().then((created) => {
        if (created) chat.send(text, created.sessionId);
      });
    },
    [active, chat, ensureConversation],
  );

  const onNewChat = useCallback(() => {
    // Land the user in the freshly-minted thread (side nav collapses, like onSelect).
    setSidebarOpen(false);
    void mintConversation();
  }, [mintConversation]);

  const onSelect = useCallback((id: string) => {
    setActiveId(id);
    setSidebarOpen(false);
  }, []);

  const sidebarItems: SidebarItem[] = conversations.map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt }));

  const placeholder = !active ? "Start a conversation…" : !chat.connected ? "Reconnecting…" : chat.running ? "Type to queue — sends when the reply lands" : "Message…";

  // Live browser pane. Dismissing hides the CURRENT url; a freshly minted URL
  // (new goal / re-mint) reopens it, matching the editor overlay behaviour.
  const dismissedUrl = useRef<string | null>(null);
  const live: LiveView | null = chat.liveView && chat.liveView.url !== dismissedUrl.current ? chat.liveView : null;
  const onCloseLive = useCallback(() => {
    if (chat.liveView) dismissedUrl.current = chat.liveView.url;
  }, [chat.liveView]);

  return (
    <div style={{ ...chatVars(theme, mode), minHeight: "100dvh", display: "flex", colorScheme: mode }}>
      {/* Side nav — full-height column with its own top toolbar toggle */}
      <Sidebar
        open={sidebarOpen}
        onOpen={() => setSidebarOpen(true)}
        onClose={() => setSidebarOpen(false)}
        conversations={sidebarItems}
        activeId={activeId}
        onSelect={onSelect}
        onNewChat={onNewChat}
        creatingNew={creatingNew}
        brand={brand}
      />

      {/* Content column: sticky header + scrollable main */}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <header
          style={{
            position: "sticky",
            top: 0,
            zIndex: 20,
            display: "flex",
            alignItems: "center",
            gap: "0.75rem",
            padding: "0 1.25rem",
            height: 56,
            flexShrink: 0,
            background: "var(--chat-surface)",
            borderBottom: "1px solid var(--chat-border)",
          }}
        >
          <div style={{ fontWeight: 600, fontSize: "0.95rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {active?.title?.trim() ? active.title : brand.name ?? "Chat"}
          </div>
          <div style={{ flex: 1 }} />
          <button
            type="button"
            aria-label={mode === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            title={mode === "dark" ? "Light theme" : "Dark theme"}
            onClick={onToggleMode}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 34,
              height: 34,
              borderRadius: 8,
              border: "1px solid var(--chat-border)",
              background: "transparent",
              color: "var(--chat-muted)",
              cursor: "pointer",
              flexShrink: 0,
              transition: "background 0.15s ease, border-color 0.15s ease, color 0.15s ease",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = "var(--chat-primary)";
              e.currentTarget.style.color = "var(--chat-primary)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = "var(--chat-border)";
              e.currentTarget.style.color = "var(--chat-muted)";
            }}
          >
            {mode === "dark" ? <IconSun size={16} /> : <IconMoon size={16} />}
          </button>
        </header>

      <main style={{ flex: "1 1 auto", minHeight: "calc(100dvh - 56px)", display: "flex" }}>
        <div
          aria-hidden={!live}
          style={{
            flex: live ? "1 1 0%" : "0 0 0%",
            minWidth: 0,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            opacity: live ? 1 : 0,
            pointerEvents: live ? "auto" : "none",
            transition: "flex 0.45s ease, opacity 0.3s ease",
          }}
        >
          {/* Cap + center the pane so the LiveBrowser window keeps a landscape,
              16:9-ish shape instead of ballooning into an ultra-wide slab when
              the viewport is large */}
          <div style={{ flex: 1, minHeight: 0, display: "flex", justifyContent: "center", overflow: "hidden" }}>
            <div style={{ width: "100%", maxWidth: 1280, minHeight: 0, display: "flex", flexDirection: "column" }}>
              {live && <LiveBrowser live={live} onClose={onCloseLive} />}
            </div>
          </div>
        </div>

        {/* Chat column — fills the width (content centered ≤760px) by default,
            shrinks to a fixed right-side panel when the browser is live */}
        <div
          style={{
            flex: live ? "0 1 420px" : "1 1 0%",
            minWidth: 0,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            transition: "flex-basis 0.45s ease, flex-grow 0.45s ease",
          }}
        >
          <div style={{ width: "100%", maxWidth: 760, margin: "0 auto", flex: 1, minHeight: 0, display: "flex", flexDirection: "column", padding: "1rem" }}>
            {loadError ? (
              <div style={{ alignSelf: "center", background: "var(--chat-surface)", border: "1px solid var(--chat-border)", borderRadius: "var(--chat-radius)", padding: "1.25rem 1.5rem", maxWidth: 420 }}>
                <div style={{ fontWeight: 600, marginBottom: "0.35rem" }}>This chat isn't available</div>
                <div style={{ fontSize: "0.82rem", color: "var(--chat-muted)" }}>{loadError}</div>
              </div>
            ) : config === null || booting ? (
              <ChatSkeleton />
            ) : (
              <FlenqChat
                brand={brand}
                suggestedPrompts={config?.suggestedPrompts ?? []}
                messages={chat.messages}
                live={chat.live}
                thinking={chat.thinking}
                reasoning={chat.reasoning}
                tools={chat.tools}
                running={chat.running}
                cancelling={false}
                sending={chat.sending}
                inputDisabled={!config}
                placeholder={placeholder}
                error={chat.error ?? pageError}
                onSend={onSend}
                onStop={chat.stop}
                scrollRef={scrollRef}
                mode={mode}
              />
            )}
          </div>
        </div>
        </main>
      </div>
    </div>
  );
}

/** Professional-grade initial-load skeleton: mimics the thread layout (message
 *  lines, tool pill, user bubble, composer) with theme-matched shimmer. No
 *  avatar circles — assistant messages don't carry one. Decorative — hidden
 *  from AT; the section stays in its normal flow so the real chat replaces it
 *  in place (no layout jump).
 */
function ChatSkeleton() {
  const block = (w: string, h: number, extra?: React.CSSProperties): React.CSSProperties => ({
    width: w,
    height: h,
    ...extra,
  });
  return (
    <div aria-hidden style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", padding: "1.25rem 1rem" }}>
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", gap: "1.1rem", overflow: "hidden" }}>
        {/* Assistant turn — two text lines */}
        <div>
          <div className="chat-skeleton" style={block("100%", 12)} />
          <div className="chat-skeleton" style={block("68%", 12, { marginTop: "0.45rem" })} />
        </div>
        {/* Tool pill */}
        <div className="chat-skeleton" style={block("188px", 30, { alignSelf: "flex-start", borderRadius: 8 })} />
        {/* Assistant turn again */}
        <div>
          <div className="chat-skeleton" style={block("100%", 12)} />
          <div className="chat-skeleton" style={block("82%", 12, { marginTop: "0.45rem" })} />
          <div className="chat-skeleton" style={block("46%", 12, { marginTop: "0.45rem" })} />
        </div>
        {/* User bubble — right-aligned pill */}
        <div className="chat-skeleton" style={block("220px", 40, { alignSelf: "flex-end", borderRadius: 16, borderTopRightRadius: 6 })} />
      </div>
      {/* Composer skeleton — mirrors the bottom composer pill */}
      <div className="chat-skeleton" style={block("100%", 54, { marginTop: "1rem", borderRadius: 999 })} />
    </div>
  );
}