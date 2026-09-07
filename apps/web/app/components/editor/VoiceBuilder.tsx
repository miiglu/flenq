/**
 * VoiceBuilder — the floating voice-builder tab for the editor
 * (docs/voice-builder-v1.md §3.6, §1).
 *
 * A bottom-center floating tab (below the canvas) that opens into a small
 * overlay:
 *   - pre-call mic gate (locked): Start → explain → browser mic permission →
 *     `startCall()`.
 *   - live controls: status pill (listening → thinking → speaking), mic level,
 *     interim + final transcript, mute, end call.
 *   - conversation history (the SDK keeps it per call) + a text input hidden
 *     behind a chevron (docs §3.6: `sendText` fallback, default off) — typed
 *     turns ride the same onTurn pipeline and get spoken back.
 *   - last graph events from the agent's `{type:"graph",...}` broadcasts (✓
 *     node / 🔗 edge / ↩️ undo / 💾 saved / ▶️ run / 🧪 test).
 *
 * All `lastCustomMessage` payloads are forwarded verbatim to `onAgentMessage`,
 * which the editor uses to apply canvas patches + the shared undo stack.
 */
import { useEffect, useRef, useState } from "react";
import { useVoiceAgent } from "@cloudflare/voice/react";
import type { TranscriptMessage } from "@cloudflare/voice";
import { Button, Dropdown } from "@carbon/react";
import {
  ChevronDown,
  ChevronUp,
  Headset,
  MicrophoneFilled,
  MicrophoneOffFilled,
  PhoneFilled,
  SendAlt,
} from "@carbon/icons-react";

const env = import.meta.env as Record<string, string | undefined>;
const ENGINE_URL = (env["VITE_ENGINE_URL"] ?? "").replace(/\/$/, "");
const API_URL = (env["VITE_API_URL"] ?? "").replace(/\/$/, "");

/** Host for the voice WS — the engine worker owns the BuilderVoiceSession DO. */
function engineHost(): string {
  if (ENGINE_URL) return ENGINE_URL;
  if (API_URL) return API_URL.replace("-api-", "-engine-");
  return typeof window !== "undefined" ? window.location.origin : "";
}

type GraphLog = { id: number; kind: string; text: string; at: number };

function graphLogFor(msg: unknown): GraphLog | null {
  if (!msg || typeof msg !== "object") return null;
  const m = msg as Record<string, unknown>;
  if (m["type"] !== "graph") return null;
  const op = String(m["op"] ?? "");
  const node = (m["node"] as { name?: string })?.name;
  const event = (m["event"] as { kind?: string; label?: string }) ?? {};
  const kindName = event.kind ?? op;
  const label = (event.label as string) ?? node ?? "";

  if (op === "run") {
    const r = (m["run"] as Record<string, unknown>) ?? {};
    const st = String(r["status"] ?? "");
    if (st === "started") return { id: 0, kind: "run", text: "▶️ test run started", at: Date.now() };
    if (st === "finished")
      return { id: 0, kind: r["ok"] ? "ok" : "fail", text: r["ok"] ? "▶️ run passed" : `▶️ run failed — ${String(r["error"] ?? "")}`, at: Date.now() };
    return { id: 0, kind: "run", text: "▶️ test run in progress…", at: Date.now() };
  }
  if (op === "test") {
    const r = (m["run"] as Record<string, unknown>) ?? {};
    return { id: 0, kind: r["ok"] ? "ok" : "fail", text: r["ok"] ? `🧪 node ok` : `🧪 node failed — ${String(r["error"] ?? "")}`, at: Date.now() };
  }
  if (op === "saved") return { id: 0, kind: "ok", text: "💾 draft saved", at: Date.now() };
  if (op === "undo" || op === "redo") return { id: 0, kind: "undo", text: op === "undo" ? "↩️ undo" : "↪️ redo", at: Date.now() };
  if (op === "apply") {
    if (kindName === "node" || kindName === "duplicate") return { id: 0, kind: "add", text: `➕ ${label ? `"${label}"` : "block"} added`, at: Date.now() };
    if (kindName === "edge") return { id: 0, kind: "edge", text: "🔗 connected", at: Date.now() };
    if (kindName === "delete") return { id: 0, kind: "del", text: `✖️ removed ${label ? `"${label}"` : "block"}`, at: Date.now() };
    if (kindName === "move") return { id: 0, kind: "move", text: "↔️ moved a block", at: Date.now() };
    if (kindName === "rename" || kindName === "prop") return { id: 0, kind: "prop", text: `✏️ updated ${label ? `"${label}"` : "a block"}`, at: Date.now() };
  }
  return null;
}

export interface VoiceBuilderProps {
  /** Account id / owner id (from auth) — part of the DO instance name. */
  userId: string;
  /** Open flow id; the builder is disabled until a flow is open + saved. */
  flowId: string | null;
  onAgentMessage: (msg: unknown) => void;
}

const DOT: Record<string, string> = {
  add: "#0f62fe",
  edge: "#1192e8",
  prop: "#009d9a",
  move: "#8a3ffc",
  del: "#da1e28",
  undo: "#6f6f6f",
  ok: "#24a148",
  fail: "#fa4d56",
  run: "#f1c21b",
};

const VOICE_HOSTS = [
  { id: "asteria", name: "Asteria (feminine, energized)" },
  { id: "luna", name: "Luna (feminine, friendly)" },
  { id: "stella", name: "Stella (feminine, clear)" },
  { id: "athena", name: "Athena (feminine, calm)" },
  { id: "hera", name: "Hera (feminine, warm)" },
  { id: "orion", name: "Orion (masculine, calm)" },
  { id: "arcas", name: "Arcas (masculine, natural)" },
  { id: "perseus", name: "Perseus (masculine, confident)" },
  { id: "angus", name: "Angus (masculine, warm Irish)" },
  { id: "orpheus", name: "Orpheus (masculine, professional)" },
  { id: "helios", name: "Helios (masculine, British)" },
  { id: "zeus", name: "Zeus (masculine, authoritative)" },
];

export default function VoiceBuilder({ userId, flowId, onAgentMessage }: VoiceBuilderProps) {
  const [open, setOpen] = useState(false);
  const [micStage, setMicStage] = useState<"idle" | "requesting" | "denied">("idle");
  const [showText, setShowText] = useState(false);
  const [text, setText] = useState("");
  const [logs, setLogs] = useState<GraphLog[]>([]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [speaker, setSpeaker] = useState("asteria");
  const [showSettings, setShowSettings] = useState(false);

  const voice = useVoiceAgent({
    agent: "flenq-builder",
    name: flowId ? `${userId}:${flowId}` : `${userId}:no-flow`,
    host: engineHost(),
    enabled: !!flowId,
    query: { speaker },
  });

  const lastMsg = voice.lastCustomMessage as unknown;
  const lastMsgRef = useRef<unknown>(null);
  useEffect(() => {
    if (lastMsg === lastMsgRef.current) return;
    lastMsgRef.current = lastMsg;
    if (lastMsg) {
      onAgentMessage(lastMsg);
      const entry = graphLogFor(lastMsg);
      if (entry) {
        entry.id = Date.now();
        setLogs((prev) => [...prev.slice(-7), entry]);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMsg]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [voice.transcript.length, open]);

  // A successful connect marks the gate as passed; a terminal error after start
  // resets it so the user can retry.
  useEffect(() => {
    if (voice.connected) setMicStage("idle");
  }, [voice.connected]);

  const [micPerm, setMicPerm] = useState<PermissionState | null>(null);

  // Browser mic-permission state, surfaced so the gate never silently fails.
  useEffect(() => {
    if (typeof navigator.permissions?.query !== "function") return;
    let cancelled = false;
    navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((s) => {
        if (cancelled) return;
        setMicPerm(s.state);
        s.onchange = () => setMicPerm(s.state);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleStart = async () => {
    // startCall() silently no-ops (and never opens the mic) unless the SDK
    // transport is already connected — so only allow it once the socket is
    // live, or the "call" looks started but has no audio/mic.
    if (!voice.connected) return;
    setMicStage("requesting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      await voice.startCall();
      setMicStage("idle");
    } catch {
      setMicStage("denied");
    }
  };

const active = voice.connected;
  const statusLabel =
    voice.status === "listening"
      ? "Listening"
      : voice.status === "thinking"
        ? "Thinking"
        : voice.status === "speaking"
          ? "Speaking"
          : voice.status === "idle"
            ? "Ready"
            : "…";
  const live = voice.status !== "idle";
  const speaking = voice.status === "speaking";
  const dotColor = voice.error ? "#fa4d56" : live ? "#24a148" : active ? "#0f62fe" : "#6f6f6f";

  // Voice-synced starburst: a 24-spoke ring behind the floating tab whose spoke
  // length dances with a smoothed random walk, driven by requestAnimationFrame
  // while the agent is actually speaking (status === "speaking"). rAF + direct
  // style writes keep it cheap — no React re-renders per frame.
  const burstRef = useRef<HTMLDivElement | null>(null);
  const burstCount = 24;
  useEffect(() => {
    if (!speaking || (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
    const heights = Array.from({ length: burstCount }, () => 0.4 + Math.random() * 0.35);
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const node = burstRef.current;
      if (node) {
        for (let i = 0; i < heights.length; i++) {
          const target = 0.4 + Math.random() * 0.6;
          heights[i] += (target - heights[i]) * Math.min(1, dt * 7);
          const el = node.children[i] as HTMLElement | undefined;
          el?.style.setProperty("--h", heights[i].toFixed(3));
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [speaking]);

  const submitText = () => {
    const t = text.trim();
    if (!t || !active) return;
    voice.sendText(t);
    setText("");
    inputRef.current?.focus();
  };

  const transcript: TranscriptMessage[] = voice.transcript ?? [];

  return (
    <div style={{ position: "fixed", bottom: "1rem", left: "50%", transform: "translateX(-50%)", zIndex: 90, display: "flex", flexDirection: "column", alignItems: "center", gap: "0.5rem" }}>
      {open && (
        <div
          style={{
            width: 340,
            maxWidth: "calc(100vw - 2rem)",
            background: "var(--cds-layer-02, #ffffff)",
            border: "1px solid var(--cds-border-subtle-01, #e0e0e0)",
            borderRadius: 12,
            boxShadow: "0 10px 30px rgba(0,0,0,0.18)",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            fontFamily: "Geist",
          }}
        >
          {/* Header */}
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.6rem 0.9rem", borderBottom: "1px solid var(--cds-border-subtle-01, #e0e0e0)" }}>
            <Headset size={18} aria-hidden />
            <span style={{ fontSize: "0.85rem", fontWeight: 600, color: "var(--cds-text-primary)", flex: 1 }}>Voice Builder</span>
            <span
              style={{
                fontSize: "0.68rem", fontWeight: 500, padding: "0.1rem 0.45rem", borderRadius: 999,
                color: live ? "var(--cds-text-primary)" : "var(--cds-text-secondary)",
                background: live ? "var(--cds-layer-accent, #e5f1ff)" : "var(--cds-layer-03, #f4f4f4)",
              }}
            >
              {statusLabel}
            </span>
            <span title={voice.error ? voice.error : undefined} style={{ width: 8, height: 8, borderRadius: "50%", background: dotColor, flexShrink: 0 }} />
          </div>

          {/* Pre-call mic gate */}
          {!active && (
            <div style={{ padding: "0.9rem 1rem", display: "flex", flexDirection: "column", gap: "0.6rem" }}>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--cds-text-secondary)", lineHeight: 1.45 }}>
                Build flows by voice — tell Flenq what to add, change, wire up, or test. Use a quiet room; you can also type below once connected.
              </p>
              {typeof micPerm === "string" && (
                <p style={{ margin: 0, fontSize: "0.72rem", color: micPerm === "denied" ? "#da1e28" : "var(--cds-text-secondary)", fontWeight: micPerm === "denied" ? 600 : 500 }}>
                  {micPerm === "granted" ? "Mic access: granted" : micPerm === "denied" ? "Mic access: blocked — allow it in your browser settings" : "Mic access: will ask on start"}
                </p>
              )}
              {micStage === "denied" && (
                <p style={{ margin: 0, fontSize: "0.75rem", color: "#da1e28" }}>
                  Microphone blocked. Allow mic access for this site in your browser, then try again.
                </p>
              )}
              {!voice.connected && flowId && (
                <p style={{ margin: 0, fontSize: "0.75rem", color: "#fa4d56", fontWeight: 600 }}>
                  {voice.error ? String(voice.error) : "Connecting to the voice builder — if this stays, check that the engine is deployed with the builder."}
                </p>
              )}
              <Button kind="tertiary" size="sm" renderIcon={PhoneFilled} onClick={handleStart} disabled={micStage === "requesting" || !flowId || !voice.connected} tooltipPosition="bottom">
                {micStage === "requesting" ? "Requesting mic…" : !voice.connected ? "Connecting…" : "Start call"}
              </Button>
              {!flowId && (
                <p style={{ margin: 0, fontSize: "0.72rem", color: "var(--cds-text-placeholder)" }}>Open and save a flow first — the builder edits the flow you have open.</p>
              )}
            </div>
          )}

          {/* Live panel */}
          {active && (
            <>
              <div style={{ padding: "0.7rem 1rem 0.4rem", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                {/* Mic level */}
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <MicrophoneFilled size={14} aria-hidden color={voice.isMuted ? "var(--cds-text-placeholder)" : "#0f62fe"} />
                  <div style={{ flex: 1, height: 5, borderRadius: 999, background: "var(--cds-layer-03, #f4f4f4)", overflow: "hidden" }}>
                    <div style={{ width: `${Math.round(((voice.audioLevel ?? 0) / 1) * 100)}%`, height: "100%", background: voice.isMuted ? "var(--cds-text-placeholder)" : "#0f62fe", transition: "width 90ms linear" }} />
                  </div>
                  <span style={{ fontSize: "0.62rem", color: "var(--cds-text-secondary)" }}>{voice.isMuted ? "muted" : `${Math.round((voice.audioLevel ?? 0) * 100)}%`}</span>
                </div>
                {voice.interimTranscript && !voice.isMuted && (
                  <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--cds-text-placeholder)", fontStyle: "italic" }}>… {voice.interimTranscript}</p>
                )}
              </div>

              {/* Transcript history */}
              <div ref={listRef} style={{ maxHeight: 180, overflowY: "auto", padding: "0.2rem 1rem 0.6rem", display: "flex", flexDirection: "column", gap: "0.3rem", borderTop: "1px solid var(--cds-border-subtle-00, transparent)" }}>
                {transcript.length === 0 && <p style={{ margin: 0, fontSize: "0.75rem", color: "var(--cds-text-placeholder)" }}>No messages yet — go ahead, I'm listening.</p>}
                {transcript.map((m, i) => (
                  <div key={i} style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start", fontSize: "0.78rem", lineHeight: 1.4 }}>
                    <span style={{ flexShrink: 0, fontSize: "0.66rem", fontWeight: 600, color: m.role === "assistant" ? "#0f62fe" : "var(--cds-text-secondary)", width: 38 }}>
                      {m.role === "assistant" ? "Flenq" : "You"}
                    </span>
                    <span style={{ color: "var(--cds-text-primary)", whiteSpace: "pre-wrap" }}>{m.text}</span>
                  </div>
                ))}
              </div>

              {/* Event log */}
              {logs.length > 0 && (
                <div style={{ padding: "0.3rem 1rem", borderTop: "1px solid var(--cds-border-subtle-00, #e0e0e0)", display: "flex", flexDirection: "column", gap: "0.15rem" }}>
                  {logs.slice(-4).map((l) => (
                    <span key={l.id} style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>{l.text}</span>
                  ))}
                </div>
              )}

              {/* Controls */}
              <div style={{ display: "flex", alignItems: "center", gap: "0.25rem", padding: "0.5rem 0.75rem", borderTop: "1px solid var(--cds-border-subtle-01, #e0e0e0)" }}>
                <Button kind="ghost" size="sm" hasIconOnly renderIcon={showText ? ChevronUp : ChevronDown} iconDescription="Type a message" onClick={() => setShowText((s) => !s)} tooltipPosition="top" />
                <Button kind="ghost" size="sm" hasIconOnly renderIcon={voice.isMuted ? MicrophoneOffFilled : MicrophoneFilled} iconDescription={voice.isMuted ? "Unmute" : "Mute"} onClick={voice.toggleMute} tooltipPosition="top" />
                <Button kind="ghost" size="sm" hasIconOnly renderIcon={ChevronUp} iconDescription={showSettings ? "Hide voice settings" : "Voice settings"} onClick={() => setShowSettings((s) => !s)} tooltipPosition="top" />
                {live ? (
                  <Button kind="danger" size="sm" renderIcon={PhoneFilled} onClick={voice.endCall} style={{ marginLeft: "auto" }}>
                    End call
                  </Button>
                ) : (
                  <Button kind="tertiary" size="sm" renderIcon={PhoneFilled} onClick={handleStart} disabled={micStage === "requesting" || !voice.connected} style={{ marginLeft: "auto" }}>
                    {micStage === "requesting" ? "Requesting mic…" : "Start call"}
                  </Button>
                )}
              </div>

              {/* Voice settings (tone/personality via Deepgram Aura-1 speaker) */}
              {showSettings && (
                <div style={{ padding: "0.5rem 0.75rem", borderTop: "1px solid var(--cds-border-subtle-00, #e0e0e0)", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                  <span style={{ fontSize: "0.7rem", fontWeight: 600, color: "var(--cds-text-secondary)" }}>Voice</span>
                  <Dropdown
                    id="voice-speaker"
                    titleText=""
                    label={VOICE_HOSTS.find((v) => v.id === speaker)?.name ?? "Choose a voice"}
                    items={VOICE_HOSTS}
                    itemToString={(v) => (v ? v.name : "")}
                    selectedItem={VOICE_HOSTS.find((v) => v.id === speaker) ?? null}
                    onChange={(e) => {
                      if (e.selectedItem) setSpeaker(e.selectedItem.id);
                    }}
                  />
                  <span style={{ fontSize: "0.66rem", color: "var(--cds-text-placeholder)" }}>Takes effect on the next call.</span>
                </div>
              )}

              {/* Text fallback (chevron, default off) */}
              {showText && (
                <div style={{ display: "flex", gap: "0.3rem", padding: "0.5rem 0.75rem 0.7rem", borderTop: "1px solid var(--cds-border-subtle-01, #e0e0e0)" }}>
                  <input
                    ref={inputRef}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") submitText();
                    }}
                    placeholder="Type instead of speaking…"
                    autoFocus
                    style={{
                      flex: 1, background: "var(--cds-field-02, #fff)", border: "1px solid var(--cds-border-strong-01, #8d8d8d)",
                      borderRadius: 6, padding: "0.35rem 0.55rem", fontSize: "0.8rem", color: "var(--cds-text-primary)", outline: "none",
                    }}
                  />
                  <Button kind="tertiary" size="sm" hasIconOnly renderIcon={SendAlt} iconDescription="Send" onClick={submitText} disabled={!text.trim()} />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Floating tab — starburst ring sits BEHIND the pill */}
      <div style={{ position: "relative" }}>
        {speaking && (
          <div
            ref={burstRef}
            aria-hidden
            style={{ position: "absolute", left: "50%", top: "50%", width: 0, height: 0, zIndex: 0 }}
          >
            {Array.from({ length: burstCount }).map((_, i) => (
              <span
                key={i}
                style={{
                  position: "absolute",
                  width: 4,
                  height: 200,
                  left: -2,
                  top: -100,
                  transform: `rotate(${i * (360 / burstCount)}deg) scaleY(var(--h, 0.5))`,
                  transformOrigin: "50% 50%",
                  background: "linear-gradient(to top, rgba(36,161,72,0) 0%, #24a148 45%, rgba(36,161,72,0.7) 100%)",
                  borderRadius: 999,
                  opacity: 0.55,
                }}
              />
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          title={flowId ? "Voice builder" : "Open a flow first to use the voice builder"}
          style={{
            display: "flex", alignItems: "center", gap: "0.45rem", cursor: flowId ? "pointer" : "not-allowed",
            background: "var(--cds-layer-02, #fff)", border: "1px solid var(--cds-border-subtle-01, #e0e0e0)",
            borderRadius: 999, height: 38, padding: "0 0.9rem", position: "relative",
            boxShadow: "0 4px 14px rgba(0,0,0,0.12)", color: "var(--cds-text-primary)",
            opacity: flowId ? 1 : 0.55, fontFamily: "Geist", fontSize: "0.8rem", fontWeight: 500,
          }}
          aria-expanded={open}
        >
          <Headset size={18} aria-hidden />
          <span>Voice</span>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: dotColor, flexShrink: 0 }} />
          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronUp size={14} aria-hidden />}
        </button>
      </div>
    </div>
  );
}