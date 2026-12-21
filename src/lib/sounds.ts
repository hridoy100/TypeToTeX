// Small, satisfying sounds for writing and compiling, made live with Web Audio
// (no sound files). Each kind can be turned on or off in Settings.
//
//   key        a premium mechanical keyboard: a deep "thock", each key with its own voice
//   success    a bright two-note chime when a compile works
//   fixed      a rising three-note chime when a compile works after errors
//   error      a gentle low "hmm" when a compile has errors (never harsh)
//   milestone  a sparkle when you reach another 100 words in this session

export type SoundKind = "key" | "space" | "enter" | "delete" | "success" | "fixed" | "error" | "milestone";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
let bus: GainNode | null = null; // typing: dry plus a short, soft room
let volume = 0.6;

function audio(): AudioContext | null {
  if (typeof window === "undefined" || !("AudioContext" in window)) return null;
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = volume;
    // A little compression keeps fast typing from stacking up into loud bursts.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination);
    // A very short room (a desk and a quiet office) makes the keys sound real rather than "in your head".
    bus = ctx.createGain();
    bus.connect(master);
    const room = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 0.12);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3) * 0.6;
    }
    room.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.18;
    const warm = ctx.createBiquadFilter();
    warm.type = "lowpass";
    warm.frequency.value = 3500;
    bus.connect(warm).connect(room).connect(wet).connect(master);
    noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.25), ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

export function setVolume(v: number) {
  volume = Math.min(1, Math.max(0, v));
  if (master) master.gain.value = volume;
}

const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);
const vary = (x: number, by = 0.08) => x * (1 + (Math.random() * 2 - 1) * by);

/**
 * One key of a well-built mechanical keyboard (lubed linear switches, a foam-filled case).
 * A key press is three sounds: a tiny crisp tick as the keycap starts to move, the deep
 * "thock" of the switch bottoming out in the case, and a lighter clack when it springs back.
 * Each key gets its own slightly different voice (as on a real board), plus a little
 * random variation, so fast typing never sounds like a loop.
 */
type Keycap = { pitch: number; body: number; gain: number; release: number; len: number };

const KEYCAPS: Record<string, Keycap> = {
  key: { pitch: 1, body: 1, gain: 1, release: 0.55, len: 1 },
  space: { pitch: 0.72, body: 0.78, gain: 1.15, release: 0.5, len: 1.6 }, // stabilised: deeper, longer
  enter: { pitch: 0.82, body: 0.86, gain: 1.12, release: 0.5, len: 1.4 },
  delete: { pitch: 1.08, body: 1.05, gain: 0.85, release: 0.6, len: 0.9 },
};

/** A stable number from 0 to 1 for a key, so the same key always sounds the same. */
function keyVoice(id: string) {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

function noiseBurst(c: AudioContext, at: number, dur: number, filters: BiquadFilterNode[], peak: number, attack = 0.001) {
  const src = c.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = vary(1, 0.2);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  let node: AudioNode = src;
  for (const f of filters) node = node.connect(f);
  node.connect(g).connect(bus!);
  src.start(at, Math.random() * 0.15, dur + 0.02);
}

function filter(c: AudioContext, type: BiquadFilterType, hz: number, q = 0.7) {
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.value = hz;
  f.Q.value = q;
  return f;
}

export type KeyboardStyle = "clicky" | "thocky";
let keyboard: KeyboardStyle = "clicky";
export function setKeyboard(style: KeyboardStyle) { keyboard = style; }

/** The snap of a clicky switch's click jacket: a sharp, bright double tick with a short ring. */
function snap(c: AudioContext, at: number, pitch: number, gain: number) {
  noiseBurst(c, at, 0.004, [filter(c, "highpass", 2200 * pitch, 0.7), filter(c, "peaking", 4600 * pitch, 2.2)], 0.55 * gain, 0.0003);
  noiseBurst(c, at + 0.0016, 0.006, [filter(c, "bandpass", 3600 * pitch, 2)], 0.3 * gain, 0.0003);
  const o = c.createOscillator();
  o.type = "triangle";
  o.frequency.value = 5200 * pitch;
  const og = c.createGain();
  og.gain.setValueAtTime(0.0001, at);
  og.gain.exponentialRampToValueAtTime(0.03 * gain, at + 0.0005);
  og.gain.exponentialRampToValueAtTime(0.0001, at + 0.012);
  o.connect(og).connect(bus!);
  o.start(at);
  o.stop(at + 0.02);
}

/** A blue-style clicky switch: a loud click partway down, a lighter bottom-out, and a click again on the way up. */
function clickyKeystroke(c: AudioContext, at: number, cap: Keycap, pitch: number, g: number, stab: boolean) {
  snap(c, at, pitch, g);
  const down = at + 0.011;
  noiseBurst(c, down, 0.03 * cap.len, [filter(c, "lowpass", 3600 * cap.body * pitch, 0.8), filter(c, "peaking", 1100 * cap.body * pitch, 2.5)], 0.22 * g, 0.001);
  noiseBurst(c, down, 0.012, [filter(c, "bandpass", 2400 * pitch, 1.4)], 0.16 * g);
  if (stab) noiseBurst(c, down, 0.06 * cap.len, [filter(c, "lowpass", 900, 0.9), filter(c, "peaking", 380, 3)], 0.3 * g, 0.002);
  const up = down + vary(0.08, 0.2) * (stab ? 1.3 : 1);
  snap(c, up, pitch * 1.06, 0.5 * g);
  noiseBurst(c, up + 0.003, 0.02, [filter(c, "lowpass", 3000 * pitch, 0.8), filter(c, "peaking", 1300 * pitch, 2)], 0.08 * g);
}

function keystroke(c: AudioContext, at: number, kind: keyof typeof KEYCAPS, id: string) {
  const cap = KEYCAPS[kind];
  const v = keyVoice(id);
  const pitch = cap.pitch * (0.94 + v * 0.12) * vary(1, 0.025);
  const g = cap.gain * vary(1, 0.08);
  if (keyboard === "clicky") return clickyKeystroke(c, at, cap, pitch, g, kind === "space" || kind === "enter");

  // 1. The keycap starts to move: a very short, bright tick.
  noiseBurst(c, at, 0.006, [filter(c, "highpass", 3800 * pitch), filter(c, "peaking", 7000, 1)], 0.12 * g);

  // 2. Bottom-out, ~8 ms later: the "thock". A resonant low body from the case and plate…
  const down = at + 0.008;
  noiseBurst(c, down, 0.045 * cap.len, [filter(c, "lowpass", 2400 * cap.body * pitch, 0.8), filter(c, "peaking", 680 * cap.body * pitch, 3)], 0.5 * g, 0.0015);
  // …a short pitched knock as the stem hits the housing (pitch falls as it settles)…
  const o = c.createOscillator();
  o.type = "sine";
  const f0 = 300 * cap.body * pitch;
  o.frequency.setValueAtTime(f0 * 1.5, down);
  o.frequency.exponentialRampToValueAtTime(f0, down + 0.012);
  const og = c.createGain();
  og.gain.setValueAtTime(0.0001, down);
  og.gain.exponentialRampToValueAtTime(0.09 * g, down + 0.002);
  og.gain.exponentialRampToValueAtTime(0.0001, down + 0.05 * cap.len);
  o.connect(og).connect(bus!);
  o.start(down);
  o.stop(down + 0.06 * cap.len);
  // …and the keycap's own plastic "clack", mid-high and dry.
  noiseBurst(c, down, 0.018, [filter(c, "bandpass", 2600 * pitch, 1.3)], 0.32 * g);

  // 3. The key springs back up a moment later: lighter and higher.
  const up = down + vary(0.085, 0.2) * (kind === "space" ? 1.3 : 1);
  noiseBurst(c, up, 0.03 * cap.len, [filter(c, "lowpass", 2800 * pitch, 0.8), filter(c, "peaking", 950 * pitch, 3)], 0.2 * g * cap.release);
  noiseBurst(c, up, 0.012, [filter(c, "bandpass", 3200 * pitch, 1.3)], 0.2 * g * cap.release);
}

/** A bell-like note: a sine with a quickly fading upper partial. */
function bell(c: AudioContext, at: number, note: number, { gain = 0.22, len = 1.3 } = {}) {
  const f = midi(note);
  for (const [ratio, amp, fade] of [[1, 1, len], [2.76, 0.3, len / 4], [5.4, 0.08, len / 8]] as const) {
    const o = c.createOscillator();
    o.type = "sine";
    o.frequency.value = f * ratio;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain * amp, at + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, at + fade);
    o.connect(g).connect(master!);
    o.start(at);
    o.stop(at + fade + 0.05);
  }
}

/** A soft, round low note for errors: gentle, not an alarm. */
function hum(c: AudioContext, at: number, note: number) {
  const o = c.createOscillator();
  o.type = "triangle";
  o.frequency.value = midi(note);
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 900;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(0.2, at + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.45);
  o.connect(lp).connect(g).connect(master!);
  o.start(at);
  o.stop(at + 0.5);
}

export function play(kind: SoundKind, keyId = "") {
  const c = audio();
  if (!c || !master || volume === 0) return;
  const t = c.currentTime + 0.005;
  switch (kind) {
    case "key": case "space": case "enter": case "delete": return keystroke(c, t, kind, keyId || kind);
    case "success": bell(c, t, 88); bell(c, t + 0.09, 95); return;
    case "fixed": bell(c, t, 84, { gain: 0.18 }); bell(c, t + 0.08, 88, { gain: 0.18 }); bell(c, t + 0.16, 91, { gain: 0.2 }); bell(c, t + 0.24, 96, { gain: 0.22, len: 1.8 }); return;
    case "error": hum(c, t, 62); hum(c, t + 0.13, 57); return;
    case "milestone":
      // A quick rising sparkle on a major pentatonic run.
      [84, 86, 88, 91, 93, 96, 100].forEach((n, i) => bell(c, t + i * 0.055, n, { gain: 0.11 + i * 0.012, len: 0.9 + i * 0.1 }));
      return;
  }
}

/** Which typing sound a key press makes, or null for keys that don't type. */
export function keySound(e: KeyboardEvent): SoundKind | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === "Enter") return "enter";
  if (e.key === " ") return "space";
  if (e.key === "Backspace" || e.key === "Delete") return "delete";
  if (e.key === "Tab") return "space";
  return e.key.length === 1 ? "key" : null;
}

/** Counts words typed in this session and says when another milestone is reached. */
export class WordCounter {
  words = 0;
  private inWord = false;
  constructor(private every = 100) {}
  /** Feed each typed key; returns the new total when it crosses a milestone. */
  key(e: KeyboardEvent): number | null {
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 && e.key !== "Enter") return null;
    const letter = e.key.length === 1 && /[\p{L}\p{N}]/u.test(e.key);
    if (letter) { this.inWord = true; return null; }
    if (!this.inWord) return null;
    this.inWord = false;
    this.words++;
    return this.words % this.every === 0 ? this.words : null;
  }
}

/** Plays a short sample of a sound for Settings: a few keys for typing. */
export function preview(kind: "typing" | "success" | "error" | "milestone") {
  if (kind !== "typing") return play(kind);
  const text = "the quick brown fox\n";
  [...text].forEach((ch, i) => setTimeout(() => play(ch === " " ? "space" : ch === "\n" ? "enter" : "key", ch), i * 95 + Math.random() * 35));
}
