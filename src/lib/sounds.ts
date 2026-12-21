import { DEFAULT_KEYBOARD, keyboardById, type KeyboardProfile } from "./keyboards";

// Recorded and synthesized sounds for writing and compiling, played with Web Audio.
//   key        a press and release on the selected keyboard
//   success    a bright two-note chime when a compile works
//   fixed      a rising three-note chime when a compile works after errors
//   error      a gentle low "hmm" when a compile has errors (never harsh)
//   milestone  a sparkle when you reach another 100 words in this session

type KeyKind = "key" | "space" | "enter" | "delete";
export type SoundKind = KeyKind | "success" | "fixed" | "error" | "milestone";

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

const KEYCAPS: Record<KeyKind, Keycap> = {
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

let keyboard: KeyboardProfile = keyboardById(DEFAULT_KEYBOARD);
let nextRecording = recordingPicker();
let previewTimers: ReturnType<typeof setTimeout>[] = [];
export function setKeyboard(id: string) {
  previewTimers.forEach(clearTimeout);
  keyboard = keyboardById(id);
  nextRecording = recordingPicker();
}

/** Choose a different take for consecutive presses, leaving special keys distinct. */
export function recordingPicker() {
  let last = 0;
  return (kind: KeyKind, count: number) => {
    if (kind !== "key") return kind === "delete" ? "backspace" : kind;
    const choices = last && count > 1 ? count - 1 : count;
    const take = 1 + Math.floor(Math.random() * choices);
    last = take === last ? count : take;
    return `key-${last}`;
  };
}

// Decode each local recording once, sharing in-flight loads during rapid typing.
const recordings = new Map<string, Promise<AudioBuffer>>();

async function recordedKey(c: AudioContext, at: number, kind: KeyKind, profile: KeyboardProfile & { samples: number }) {
  const file = nextRecording(kind, profile.samples);
  const url = `/sounds/typing/${profile.id}/${file}.wav`;
  let pending = recordings.get(url);
  if (!pending) {
    pending = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error(`Cannot load ${url}`);
      return c.decodeAudioData(await response.arrayBuffer());
    });
    recordings.set(url, pending);
  }
  try {
    const buffer = await pending;
    if (keyboard !== profile || !master || !volume) return;
    const source = c.createBufferSource();
    source.buffer = buffer;
    source.connect(master); // The recordings already contain the room and key release.
    source.start(at);
  } catch (error) {
    if (recordings.get(url) === pending) recordings.delete(url);
    console.warn("Could not play keyboard recording", error);
  }
}

/** The snap of a clicky switch's click jacket: a sharp, bright double tick with a short ring. */
function snap(c: AudioContext, at: number, hz: number, gain: number) {
  noiseBurst(c, at, 0.004, [filter(c, "highpass", hz * 0.48, 0.7), filter(c, "peaking", hz, 2.2)], 0.55 * gain, 0.0003);
  noiseBurst(c, at + 0.0016, 0.006, [filter(c, "bandpass", hz * 0.78, 2)], 0.3 * gain, 0.0003);
  const o = c.createOscillator();
  o.type = "triangle";
  o.frequency.value = hz * 1.13;
  const og = c.createGain();
  og.gain.setValueAtTime(0.0001, at);
  og.gain.exponentialRampToValueAtTime(0.03 * gain, at + 0.0005);
  og.gain.exponentialRampToValueAtTime(0.0001, at + 0.012);
  o.connect(og).connect(bus!);
  o.start(at);
  o.stop(at + 0.02);
}

/** One key press on the chosen keyboard. */
function keystroke(c: AudioContext, at: number, kind: KeyKind, id: string) {
  const k = keyboard;
  if ("samples" in k) return void recordedKey(c, at, kind, k);
  const cap = KEYCAPS[kind];
  const v = keyVoice(id);
  const pitch = cap.pitch * (0.94 + v * 0.12) * vary(1, 0.025);
  const g = cap.gain * vary(1, 0.08);
  const stab = kind === "space" || kind === "enter";

  if (k.top) noiseBurst(c, at, 0.006, [filter(c, "highpass", k.top.hz * pitch), filter(c, "peaking", 7000, 1)], k.top.gain * g);
  if (k.click) snap(c, at, k.click.hz * pitch, k.click.gain * g);
  if (k.bump) noiseBurst(c, at + 0.004, 0.008, [filter(c, "bandpass", k.bump.hz * pitch, 1.5)], k.bump.gain * g * 0.5);

  // Bottom-out: the body of the sound.
  const down = at + k.body.delay;
  const b = k.body;
  noiseBurst(c, down, b.len * cap.len, [filter(c, "lowpass", b.brightness * cap.body * pitch, 0.8), filter(c, "peaking", b.hz * cap.body * pitch, b.q)], b.gain * g, 0.0015);
  if (k.knock) {
    const o = c.createOscillator();
    o.type = "sine";
    const f0 = k.knock.hz * cap.body * pitch;
    o.frequency.setValueAtTime(f0 * 1.5, down);
    o.frequency.exponentialRampToValueAtTime(f0, down + 0.012);
    const og = c.createGain();
    og.gain.setValueAtTime(0.0001, down);
    og.gain.exponentialRampToValueAtTime(k.knock.gain * g, down + 0.002);
    og.gain.exponentialRampToValueAtTime(0.0001, down + 0.05 * cap.len);
    o.connect(og).connect(bus!);
    o.start(down);
    o.stop(down + 0.06 * cap.len);
  }
  noiseBurst(c, down, 0.016, [filter(c, "bandpass", k.clack.hz * pitch, 1.3)], k.clack.gain * g);
  if (stab && k.stab) noiseBurst(c, down, 0.06 * cap.len, [filter(c, "lowpass", 900, 0.9), filter(c, "peaking", 380, 3)], k.stab * g, 0.002);

  // The key springs back up: lighter and higher.
  const up = down + vary(k.release.delay, 0.2) * (stab ? 1.3 : 1);
  const r = k.release.gain * g * cap.release * 1.8;
  noiseBurst(c, up, 0.03 * cap.len, [filter(c, "lowpass", k.release.hz * 2.9 * pitch, 0.8), filter(c, "peaking", k.release.hz * pitch, 3)], r);
  noiseBurst(c, up, 0.012, [filter(c, "bandpass", k.release.hz * 3.3 * pitch, 1.3)], r);
  if (k.click?.onRelease) snap(c, up, k.click.hz * pitch * 1.06, k.click.gain * k.click.onRelease * g);

  if (kind === "enter" && k.bell) {
    bell(c, up + 0.05, 96, { gain: 0.08, len: 1.4 });
    noiseBurst(c, up + 0.03, 0.25, [filter(c, "bandpass", 1800, 0.8)], 0.05, 0.05); // the carriage sliding back
  }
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
  previewTimers.forEach(clearTimeout);
  if (!audio() || !volume) return;
  const text = "the quick brown fox\n";
  previewTimers = [...text].map((ch, i) => setTimeout(() => play(ch === " " ? "space" : ch === "\n" ? "enter" : "key", ch), i * 95 + Math.random() * 35));
}
