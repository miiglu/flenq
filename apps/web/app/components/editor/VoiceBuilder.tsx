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
import type { TranscriptMessage, VoiceStatus } from "@cloudflare/voice";
import { playCue } from "./sound-cues";
import { Button, Layer } from "@carbon/react";
import {
  Checkmark,
  ChevronDown,
  ChevronUp,
  Close,
  Headset,
  Idea,
  MicrophoneFilled,
  MicrophoneOffFilled,
  PhoneFilled,
  RecordingFilled,
  SendAlt,
  Settings,
  ToolsAlt,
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

/** P2.6 — map a DO graph broadcast op to an honest working-state label shown in
 *  the floating pill during the silent build time (instead of a generic
 *  "Thinking"): the canvas IS changing, so tell the user what phase it's in.
 *  Superseded by "Speaking…" the moment actual audio flows. */
const WORKING_LABELS: Record<string, string> = {
  apply: "Building…",
  flow_created: "Building…",
  undo: "Building…",
  redo: "Building…",
  test: "Testing…",
  run: "Running…",
  saved: "Saved",
};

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
  if (op === "flow_created") return { id: 0, kind: "ok", text: "🆕 flow created", at: Date.now() };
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
  /** Open flow id; with none, the builder creates a new flow from an idea. */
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
  { id: "thalia", name: "Thalia (feminine, American)" },
  { id: "andromeda", name: "Andromeda (feminine, American)" },
  { id: "helena", name: "Helena (feminine, American)" },
  { id: "apollo", name: "Apollo (masculine, American)" },
  { id: "arcas", name: "Arcas (masculine, American)" },
  { id: "aries", name: "Aries (masculine, American)" },
  { id: "asteria", name: "Asteria (feminine, American)" },
  { id: "athena", name: "Athena (feminine, American)" },
  { id: "atlas", name: "Atlas (masculine, American)" },
  { id: "aurora", name: "Aurora (feminine, American)" },
  { id: "callista", name: "Callista (feminine, American)" },
  { id: "cora", name: "Cora (feminine, American)" },
  { id: "cordelia", name: "Cordelia (feminine, American)" },
  { id: "delia", name: "Delia (feminine, American)" },
  { id: "draco", name: "Draco (masculine, British)" },
  { id: "electra", name: "Electra (feminine, American)" },
  { id: "harmonia", name: "Harmonia (feminine, American)" },
  { id: "hera", name: "Hera (feminine, American)" },
  { id: "hermes", name: "Hermes (masculine, American)" },
  { id: "hyperion", name: "Hyperion (masculine, Australian)" },
  { id: "iris", name: "Iris (feminine, American)" },
  { id: "janus", name: "Janus (feminine, American)" },
  { id: "juno", name: "Juno (feminine, American)" },
  { id: "jupiter", name: "Jupiter (masculine, American)" },
  { id: "luna", name: "Luna (feminine, American)" },
  { id: "mars", name: "Mars (masculine, American)" },
  { id: "minerva", name: "Minerva (feminine, American)" },
  { id: "neptune", name: "Neptune (masculine, American)" },
  { id: "odysseus", name: "Odysseus (masculine, American)" },
  { id: "ophelia", name: "Ophelia (feminine, American)" },
  { id: "orion", name: "Orion (masculine, American)" },
  { id: "orpheus", name: "Orpheus (masculine, American)" },
  { id: "pandora", name: "Pandora (feminine, British)" },
  { id: "phoebe", name: "Phoebe (feminine, American)" },
  { id: "pluto", name: "Pluto (masculine, American)" },
  { id: "saturn", name: "Saturn (masculine, American)" },
  { id: "selene", name: "Selene (feminine, American)" },
  { id: "amalthea", name: "Amalthea (feminine, Filipino)" },
  { id: "theia", name: "Theia (feminine, Australian)" },
  { id: "vesta", name: "Vesta (feminine, American)" },
  { id: "zeus", name: "Zeus (masculine, American)" },
];

export default function VoiceBuilder({ userId, flowId, onAgentMessage }: VoiceBuilderProps) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<"hidden" | "entering" | "open" | "leaving">("hidden");
  const [micStage, setMicStage] = useState<"idle" | "requesting" | "denied">("idle");
  const [showText, setShowText] = useState(false);
  const [text, setText] = useState("");
  const [logs, setLogs] = useState<GraphLog[]>([]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [speaker, setSpeaker] = useState("asteria");
  const [showSettings, setShowSettings] = useState(false);
  const [settingsPhase, setSettingsPhase] = useState<"hidden" | "entering" | "open" | "leaving">("hidden");
  // The flow the CURRENT call is bound to, frozen at start so the engine
  // identity (and the socket) can't change mid-call when the editor switches
  // to a freshly-created flow (flow_created). Reset when the call ends so the
  // next call uses whatever flow is open then.
  const [callFlowId, setCallFlowId] = useState<string | null | undefined>(undefined);
  const prevStatusRef = useRef<string>("idle");

  const toggleSettings = () => {
    if (settingsPhase === "hidden" || settingsPhase === "leaving") {
      setShowSettings(true);
      setSettingsPhase("entering");
    } else {
      setShowSettings(false);
      setSettingsPhase("leaving");
    }
  };

  // Same Carbon-motion dance as the card, but keyed to the settings panel.
  useEffect(() => {
    if (settingsPhase === "entering") {
      const raf = requestAnimationFrame(() => requestAnimationFrame(() => setSettingsPhase("open")));
      return () => cancelAnimationFrame(raf);
    }
    if (settingsPhase === "leaving") {
      const t = window.setTimeout(() => setSettingsPhase("hidden"), 160);
      return () => window.clearTimeout(t);
    }
  }, [settingsPhase]);

  const togglePanel = () => {
    if (phase === "hidden" || phase === "leaving") {
      setOpen(true);
      setPhase("entering");
    } else {
      setOpen(false);
      setPhase("leaving");
    }
  };

  // @carbon/motion: entrance (moderate-02, 240ms) on open; exit (moderate-01,
  // 150ms) on close; both eased with Carbon's entrance/exit curves.
  useEffect(() => {
    if (phase === "entering") {
      const raf = requestAnimationFrame(() => requestAnimationFrame(() => setPhase("open")));
      return () => cancelAnimationFrame(raf);
    }
    if (phase === "leaving") {
      const t = window.setTimeout(() => setPhase("hidden"), 160);
      return () => window.clearTimeout(t);
    }
  }, [phase]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setPhase("leaving");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const cardClass = [
    "flenq-vb-card",
    phase === "open" ? "flenq-vb-card--open" : "",
    phase === "leaving" ? "flenq-vb-card--leaving" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const voice = useVoiceAgent({
    agent: "flenq-builder",
    name: (callFlowId !== undefined ? callFlowId : flowId)
      ? `${userId}:${callFlowId !== undefined ? callFlowId : flowId}`
      : `${userId}:no-flow`,
    host: engineHost(),
    enabled: true,
    query: { speaker },
    // The SDK's barge-in VAD stops playback when mic RMS stays above
    // interruptThreshold for interruptChunks frames while audio is playing.
    // Its defaults (0.05/−26dB, 2 frames) are so twitchy that the assistant's
    // own voice leaking into the mic (or room noise) spuriously cuts the reply
    // short — the "stops at 'here are five'" symptom. Raise the bar so only
    // deliberate speech interrupts; real speech (RMS ~0.2–0.6) still wins.
    interruptThreshold: 0.14,
    interruptChunks: 4,
  });

  // Freeze the voice identity at call start (whatever flow is open then), and
  // release it when the call ends so the next call follows the open flow.
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = voice.status;
    if (prev === "idle" && voice.status !== "idle") setCallFlowId(flowId);
    else if (voice.status === "idle" && prev !== "idle") setCallFlowId(undefined);
  }, [voice.status, flowId]);

  // Audible state cues: listening = one soft tone on entry. Transitions only —
  // steady-state re-renders stay quiet.
  const cuePrevStatus = useRef(voice.status);
  useEffect(() => {
    const prev = cuePrevStatus.current;
    cuePrevStatus.current = voice.status;
    if (prev === voice.status) return;
    if (voice.status === "listening") playCue("listen");
  }, [voice.status]);

  // Thinking = a calm repeating pulse for the whole think phase: rings on entry,
  // then a soft tone every ~1.3s until the model finishes and the status moves on.
  useEffect(() => {
    if (voice.status !== "thinking") return;
    playCue("think");
    const id = window.setInterval(() => playCue("think"), 1300);
    return () => window.clearInterval(id);
  }, [voice.status]);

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

  // P2.6 — drive the pill's working state off the last graph broadcast while the
  // turn is live. Reads are idempotent (same lastCustomMessage = no-op), so this
  // re-runs cheaply on every message.
  const workingSeen = useRef<unknown>(null);
  const [workingOp, setWorkingOp] = useState<string | null>(null);
  useEffect(() => {
    if (!lastMsg || lastMsg === workingSeen.current) return;
    workingSeen.current = lastMsg;
    if (typeof lastMsg !== "object" || lastMsg === null) return;
    const m = lastMsg as Record<string, unknown>;
    if (m["type"] !== "graph") return;
    const label = WORKING_LABELS[String(m["op"] ?? "")];
    if (label) {
      setWorkingOp(label);
      playCue("build");
    }
  }, [lastMsg]);

  // A new turn's generation starts by flipping to "thinking" — clear the previous
  // turn's working label so "Building…" never bleeds into the next request.
  useEffect(() => {
    if (voice.status === "thinking") setWorkingOp(null);
  }, [voice.status]);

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
  const dotColor = voice.error ? "#fa4d56" : live ? "#24a148" : active ? "#0f62fe" : "#6f6f6f";

  // Turn-active audio signal. The SDK flips to "speaking" the moment each audio
  // buffer is SENT and back to "listening" the instant a buffer drains (its
  // barge-in window) — so `status === "speaking"` blinks once per sentence and
  // stops mid-reply. Instead we treat the turn as live from the first "thinking"
  // (covers the text-then-audio gap so it never feels dead) through the pullup
  // of its final playout. The SDK's turn-end marker — one `metrics` message sent
  // exactly once after the reply's final audio is handed off — fires before the
  // last sentence has actually finished playing in the browser, so on `metrics`
  // we hold the signal live for a tail sized by the final sentence's transcript
  // text (the only playback clue the API offers). The signal ends with the sound.
  const [speechActive, setSpeechActive] = useState(false);
  const turnState = useRef({ started: false, ended: true });
  const metricsSeen = useRef<unknown>(null);
  const tailTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const st = turnState.current;
    if (voice.status === "thinking" || voice.status === "speaking") {
      st.started = true;
      st.ended = false;
      if (tailTimer.current !== undefined) {
        clearTimeout(tailTimer.current);
        tailTimer.current = undefined;
      }
    } else if (voice.status === "idle") {
      st.started = false;
      st.ended = true;
      if (tailTimer.current !== undefined) {
        clearTimeout(tailTimer.current);
        tailTimer.current = undefined;
      }
    }
    if (voice.metrics && voice.metrics !== metricsSeen.current) {
      metricsSeen.current = voice.metrics;
      st.started = true;
      st.ended = false; // final audio just handed off — hold live through its playout
      if (tailTimer.current !== undefined) clearTimeout(tailTimer.current);
      tailTimer.current = window.setTimeout(() => {
        tailTimer.current = undefined;
        st.ended = true;
        setSpeechActive(false);
      }, estimateTailDuration(voice.transcript));
    }
    setSpeechActive(st.started && !st.ended && voice.status !== "idle");
    return () => {
      if (tailTimer.current !== undefined) clearTimeout(tailTimer.current);
    };
  }, [voice.status, voice.metrics, voice.transcript]);

  // Playback-cut observability. The SDK gives no playback-completed signal, but
  // it DOES drop straight to "listening" (with no `metrics` marker) when its VAD
  // barges in and cuts the reply. Log that transition so we can tell a real
  // barge-in (high mic audioLevel) apart from a spurious one (near-zero, e.g.
  // the assistant's own audio leaking into the mic) — which is what
  // interruptThreshold/interruptChunks above are tuned against.
  const cutStatusRef = useRef<VoiceStatus | null>(null);
  const cutMetricsSeen = useRef<unknown>(null);
  useEffect(() => {
    const prev = cutStatusRef.current;
    cutStatusRef.current = voice.status;
    if (voice.status === "thinking") {
      // New reply about to start — arm the detector and reset metrics once.
      cutMetricsSeen.current = null;
      return;
    }
    if (voice.status !== "listening") return;
    if (voice.metrics) cutMetricsSeen.current = voice.metrics;
    if (prev && prev !== "listening" && cutMetricsSeen.current === null && turnState.current.started) {
      console.warn("[VoiceBuilder] reply cut short (listening before metrics)", {
        audioLevel: voice.audioLevel,
        hadStarted: turnState.current.started,
        at: performance.now(),
      });
    }
  }, [voice.status, voice.metrics, voice.audioLevel]);

  // The API exposes no playback-completed signal, so the tail is the last
  // assistant sentence's transcript text scaled by a stable TTS speech rate
  // (~15 chars/sec), clamped to a sane range. Self-scaling: short final sentence
  // → short tail, long → longer tail.
  function estimateTailDuration(transcript: TranscriptMessage[] | null | undefined): number {
    let last = "";
    const msgs = transcript ?? [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === "assistant" && msgs[i].text.trim().length > 0) {
        last = msgs[i].text.trim();
        break;
      }
    }
    return Math.min(6000, Math.max(400, Math.round((last.length / 15) * 1000) + 350));
  }

  // While draining between sentences (audio still audible, barge-in window), the
  // pill stays on the turn instead of flashing back to "Listening".
  const workingLabel = voice.status === "thinking" && workingOp ? workingOp : statusLabel;
  const pillLabel = speechActive && voice.status === "listening" ? "Speaking…" : workingLabel;
  // Closed-card state widget: icon + ring + label under the pill. Building is
  // the only state that animates its ring; the starburst behind the pill still
  // plays for thinking/speaking, so the states themselves carry no burst.
  const widget = (() => {
    if (voice.status === "thinking" && workingOp) {
      return { icon: ToolsAlt, label: workingOp.replace(/…$/, ""), spin: true, color: undefined as string | undefined };
    }
    switch (voice.status) {
      case "listening":
        return { icon: MicrophoneFilled, label: "Listening", spin: false, color: "#0f62fe" };
      case "thinking":
        return { icon: Idea, label: "Thinking", spin: false, color: "#8a3ffc" };
      case "speaking":
        return { icon: RecordingFilled, label: "Speaking", spin: false, color: "#14b8a6" };
      default:
        return null;
    }
  })();
  const showWidget = Boolean(widget) && active && live && !open;
  // Animated gradient ring around the plain "Voice" pill while the mic is
  // listening (restored apart from the widget — it was not meant to be dropped).
  const listenRing = !showWidget && active && voice.status === "listening";

  // Voice-synced starburst: a 24-spoke ring behind the floating tab whose spoke
  // length dances with a smoothed random walk, driven by requestAnimationFrame
  // while the turn is live. The animation's SPEED and INTENSITY shift with the
  // voice pipeline phase — fast/wide during "speaking" (audio bytes flowing),
  // slow/breath during "thinking" (generating), gentle during drain gaps — so
  // the burst visually follows the audio output, not just the on/off state.
  const burstRef = useRef<HTMLDivElement | null>(null);
  const burstCount = 24;
  const burstOpacity = voice.status === "speaking" ? 0.65 : voice.status === "thinking" ? 0.35 : speechActive ? 0.5 : 0;
  const voicePhase = useRef("idle");
  useEffect(() => {
    voicePhase.current = voice.status === "speaking" ? "speaking"
      : voice.status === "thinking" ? "thinking"
        : speechActive ? "draining"
          : "idle";
  }, [voice.status, speechActive]);
  useEffect(() => {
    if (!speechActive || (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
    const heights = Array.from({ length: burstCount }, () => 0.4 + Math.random() * 0.35);
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const node = burstRef.current;
      if (node) {
        const phase = voicePhase.current;
        for (let i = 0; i < heights.length; i++) {
          let targetMin: number;
          let targetMax: number;
          let speed: number;
          if (phase === "speaking") {
            targetMin = 0.2;
            targetMax = 1.0;
            speed = 9;
          } else if (phase === "thinking") {
            targetMin = 0.35;
            targetMax = 0.55;
            speed = 2;
          } else if (phase === "draining") {
            targetMin = 0.3;
            targetMax = 0.65;
            speed = 4;
          } else {
            targetMin = 0.4;
            targetMax = 0.4;
            speed = 1;
          }
          const target = targetMin + Math.random() * (targetMax - targetMin);
          heights[i] += (target - heights[i]) * Math.min(1, dt * speed);
          const el = node.children[i] as HTMLElement | undefined;
          el?.style.setProperty("--h", heights[i].toFixed(3));
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [speechActive]);

  const submitText = () => {
    const t = text.trim();
    if (!t || !active) return;
    voice.sendText(t);
    setText("");
    inputRef.current?.focus();
  };

  const transcript: TranscriptMessage[] = voice.transcript ?? [];

  return (
    <div style={{ position: "fixed", bottom: "1.5rem", left: "50%", transform: "translateX(-50%)", zIndex: 90, display: "flex", flexDirection: "column", alignItems: "center", gap: "0.5rem" }}>
      {phase !== "hidden" && (
        <Layer
          level={2}
          className={cardClass}
          id="flenq-vb-card"
          role="dialog"
          aria-label="Voice Builder"
          aria-hidden={phase !== "open"}
          aria-live="polite"
        >
          <div className="flenq-vb-card__header">
<span className="flenq-vb-card__icon" aria-hidden>
            <Headset size={18} />
          </span>
          <span className="flenq-vb-card__title">Voice Builder</span>
          <span
              className="flenq-vb-card__status"
              style={{
                color: live ? "var(--cds-text-primary)" : "var(--cds-text-secondary)",
                background: live ? "var(--cds-layer-accent)" : "var(--cds-layer-03)",
              }}
            >
              {pillLabel}
            </span>
            <span title={voice.error ? voice.error : undefined} style={{ width: 8, height: 8, borderRadius: "50%", background: dotColor, flexShrink: 0 }} />
            <Button kind="ghost" size="sm" hasIconOnly renderIcon={Close} iconDescription="Close voice builder" onClick={togglePanel} tooltipPosition="bottom" />
          </div>

          {/* Pre-call mic gate */}
          {!active && (
            <div style={{ padding: "0.9rem 1rem", display: "flex", flexDirection: "column", gap: "0.6rem" }}>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--cds-text-secondary)", lineHeight: 1.45 }}>
                Build flows by voice — give me an idea and Flenq will create a flow for it, tell it what to add, change, wire up, or test. Use a quiet room; you can also type below once connected.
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
              {!voice.connected && (
                <p style={{ margin: 0, fontSize: "0.75rem", color: "#fa4d56", fontWeight: 600 }}>
                  {voice.error ? String(voice.error) : "Connecting to the voice builder — if this stays, check that the engine is deployed with the builder."}
                </p>
              )}
              <Button kind="tertiary" size="sm" renderIcon={PhoneFilled} onClick={handleStart} disabled={micStage === "requesting" || !voice.connected} tooltipPosition="bottom">
                {micStage === "requesting" ? "Requesting mic…" : !voice.connected ? "Connecting…" : "Start call"}
              </Button>
              {!flowId && (
                <p style={{ margin: 0, fontSize: "0.72rem", color: "var(--cds-text-placeholder)" }}>No flow open — describe an idea and Flenq will create a new flow for you on the spot.</p>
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
                {live ? (
                  <Button kind="danger" size="sm" renderIcon={PhoneFilled} onClick={voice.endCall} style={{ marginLeft: "auto" }}>
                    End call
                  </Button>
                ) : (
                  <Button kind="tertiary" size="sm" renderIcon={PhoneFilled} onClick={handleStart} disabled={micStage === "requesting" || !voice.connected} style={{ marginLeft: "auto" }}>
                    {micStage === "requesting" ? "Requesting mic…" : "Start call"}
                  </Button>
                )}
                <Button kind="ghost" size="sm" hasIconOnly renderIcon={Settings} iconDescription={showSettings ? "Hide voice settings" : "Voice settings"} onClick={toggleSettings} tooltipPosition="top" />
              </div>

              {/* Voice settings (tone/personality via Deepgram Aura-2 speaker) —
                  animated panel that slides in to the RIGHT of the card, so the
                  list never runs off the bottom of the screen. */}
              {settingsPhase !== "hidden" && (
                <div
                  className={[
                    "flenq-vb-settings",
                    settingsPhase === "open" ? "flenq-vb-settings--open" : "",
                    settingsPhase === "leaving" ? "flenq-vb-settings--leaving" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  role="dialog"
                  aria-label="Voice settings"
                  aria-hidden={settingsPhase !== "open"}
                >
                  <div className="flenq-vb-settings__header">
                    <span className="flenq-vb-settings__title">Voice</span>
                    <Button kind="ghost" size="sm" hasIconOnly renderIcon={Close} iconDescription="Close voice settings" onClick={toggleSettings} tooltipPosition="bottom" />
                  </div>
                  <ul className="flenq-vb-settings__list">
                    {VOICE_HOSTS.map((v) => (
                      <li key={v.id}>
                        <button
                          type="button"
                          className={`flenq-vb-settings__item${v.id === speaker ? " flenq-vb-settings__item--selected" : ""}`}
                          onClick={() => setSpeaker(v.id)}
                          aria-pressed={v.id === speaker}
                        >
                          <span className="flenq-vb-settings__name">{v.name}</span>
                          {v.id === speaker && <Checkmark size={14} className="flenq-vb-settings__check" />}
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="flenq-vb-settings__foot">Takes effect on the next call.</div>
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
        </Layer>
      )}

      {/* Floating tab — starburst ring sits BEHIND the pill */}
      <div style={{ position: "relative" }}>
        <div className={live ? "flenq-vb-float flenq-vb-float--live" : "flenq-vb-float"} style={{ position: "relative" }}>
          {speechActive && (
            <div
              ref={burstRef}
              aria-hidden
              style={{ position: "absolute", left: "50%", top: "50%", width: 0, height: 0, zIndex: 0, opacity: burstOpacity, transition: "opacity 0.4s ease" }}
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
                    background: "linear-gradient(to top, rgba(20,184,166,0) 0%, #14b8a6 45%, rgba(20,184,166,0.7) 100%)",
                    borderRadius: 999,
                    opacity: 0.55,
                  }}
                />
              ))}
            </div>
          )}
          {listenRing && (
            <div
              className="flenq-vb-pill-ring"
              aria-hidden
              style={{ position: "absolute", inset: -2, borderRadius: 999, zIndex: 0 }}
            />
          )}
          {showWidget && widget ? (
            <button
              type="button"
              className="flenq-vb-widget"
              onClick={togglePanel}
              title="Voice builder — create or edit flows by voice"
              aria-expanded={open}
              aria-controls="flenq-vb-card"
            >
              <span
                className={`flenq-vb-widget__ring${widget.spin ? " flenq-vb-widget__ring--spin" : " flenq-vb-widget__ring--static"}`}
                style={widget.spin || !widget.color ? undefined : { border: `2px solid ${widget.color}` }}
              >
                <widget.icon size={20} aria-hidden />
              </span>
              <span className="flenq-vb-widget__label">{widget.label}</span>
            </button>
          ) : (
          <button
            type="button"
            className="flenq-vb-pill"
            onClick={togglePanel}
            title="Voice builder — create or edit flows by voice"
            aria-expanded={open}
            aria-controls="flenq-vb-card"
          style={{
            position: "relative",
            display: "flex",
            alignItems: "center",
            gap: "0.45rem",
            borderRadius: 999,
            height: 38,
            padding: "0 0.9rem",
            background: "var(--cds-layer-02)",
            border: "1px solid var(--cds-border-subtle-01)",
            color: "var(--cds-text-primary)",
            fontSize: "0.8rem",
            fontWeight: 500,
            cursor: "pointer",
          }}
        >
          <Headset size={18} aria-hidden />
          <span>Voice</span>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: dotColor, flexShrink: 0 }} />
          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronUp size={14} aria-hidden />}
        </button>
        )}
        </div>
      </div>
    </div>
  );
}