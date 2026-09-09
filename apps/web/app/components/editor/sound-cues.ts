/**
 * Minimal state-transition cue engine for the voice builder. Each state
 * (listening / thinking / building) gets a short, distinct synthesized tone so
 * the user hears the agent's phase change even when looking elsewhere. Uses the
 * Web Audio API — no audio assets, no latency, no network.
 *
 * Tones are intentionally soft and brief (short attack/release envelopes), so
 * repeated cues feel like gentle system feedback rather than beeps.
 */

export type CueKind = "listen" | "think" | "build";

let ctx: AudioContext | null = null;

function ensureCtx(): AudioContext | null {
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** Play a shaped tone: freq → dur, fast attack, gentle release. Clean single
 *  sine — the "professional" register; no effects or glitter. */
function blip(freq: number, dur: number, volume = 0.18, when = 0): void {
  const ac = ensureCtx();
  if (!ac) return;
  try {
    const t = ac.currentTime + when;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  } catch {
    // Audio not available — cues are cosmetic, never break the flow.
  }
}

/** Rippling "thinking" pulse: the tone swells gently up and back down (like a
 *  drop on water), and successive pulses step softly through a pitch cycle so
 *  it reads as organic feedback, never a flat timer. */
let ripplePulse = 0;
const RIPPLE_SHAPE = [1, 1.0595, 1.1225, 1.0595];
function ripple(freq: number, dur: number, volume = 0.14): void {
  const ac = ensureCtx();
  if (!ac) return;
  try {
    const t = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq * 0.95, t);
    osc.frequency.linearRampToValueAtTime(freq * 1.04, t + dur * 0.5);
    osc.frequency.linearRampToValueAtTime(freq, t + dur);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  } catch {
    // Audio not available — cues are cosmetic, never break the flow.
  }
}

/** Per-kind cue definitions: listening = soft single tone; thinking = a quiet
 *  rippling pulse (repeated by the UI for the whole think phase); building =
 *  tiny work tick. */
const CUES: Record<CueKind, () => void> = {
  listen: () => blip(415, 0.18, 0.16),
  think: () => {
    const step = RIPPLE_SHAPE[ripplePulse % RIPPLE_SHAPE.length] as number;
    ripplePulse += 1;
    ripple(466 * step, 0.24, 0.14);
  },
  build: () => blip(1568, 0.05, 0.1),
};

// Throttle so a burst of graph ops in one batch sounds like one "working" tick.
const lastPlayedAt: Partial<Record<CueKind, number>> = {};
const THROTTLE_MS: Record<CueKind, number> = { listen: 0, think: 0, build: 260 };

export function playCue(kind: CueKind): void {
  const now = performance.now();
  const last = lastPlayedAt[kind];
  if (last !== undefined && now - last < THROTTLE_MS[kind]) return;
  lastPlayedAt[kind] = now;
  CUES[kind]();
}