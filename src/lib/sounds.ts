// Small, satisfying sounds for writing and compiling, made live with Web Audio
// (no sound files). Each kind can be turned on or off in Settings.
//
//   key        a soft mechanical-keyboard tick, a little different every time
//   success    a bright two-note chime when a compile works
//   fixed      a rising three-note chime when a compile works after errors
//   error      a gentle low "hmm" when a compile has errors (never harsh)
//   milestone  a sparkle when you reach another 100 words in this session

export type SoundKind = "key" | "space" | "enter" | "delete" | "success" | "fixed" | "error" | "milestone";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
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

/** A short burst of filtered noise plus a low thump: one key press. */
function tick(c: AudioContext, at: number, { hz = 3200, thump = 210, gain = 0.32, decay = 0.035 } = {}) {
  const src = c.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = vary(1, 0.15);
  const band = c.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = vary(hz, 0.12);
  band.Q.value = 1.2;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  src.connect(band).connect(g).connect(master!);
  src.start(at, Math.random() * 0.2, decay + 0.02);

  const o = c.createOscillator();
  o.frequency.value = vary(thump, 0.1);
  const og = c.createGain();
  og.gain.setValueAtTime(gain * 0.5, at);
  og.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
  o.connect(og).connect(master!);
  o.start(at);
  o.stop(at + 0.06);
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

export function play(kind: SoundKind) {
  const c = audio();
  if (!c || !master || volume === 0) return;
  const t = c.currentTime + 0.005;
  switch (kind) {
    case "key": return tick(c, t);
    case "space": return tick(c, t, { hz: 1900, thump: 150, gain: 0.36, decay: 0.05 });
    case "enter": return tick(c, t, { hz: 1600, thump: 120, gain: 0.42, decay: 0.07 });
    case "delete": return tick(c, t, { hz: 4200, thump: 260, gain: 0.24, decay: 0.03 });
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
  (["key", "key", "key", "space", "key", "key", "enter"] as const).forEach((k, i) => setTimeout(() => play(k), i * 110 + Math.random() * 30));
}
