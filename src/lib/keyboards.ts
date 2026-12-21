// The keyboard sounds you can pick in Settings › Sounds › Keyboard.
//
// Recorded profiles use key-1.wav through key-N.wav plus space.wav, enter.wav and
// backspace.wav under public/sounds/typing/<id>/. Synthesized profiles use layers:
//
//   top      a tiny crisp tick as the keycap starts to move
//   click    the sharp snap of a clicky switch partway down (and, by onRelease, on the way up)
//   bump     the soft tick of a tactile switch's bump
//   body     the bottom-out: filtered noise with a resonance at `hz` (the "thock" lives here)
//   knock    a short pitched knock as the stem hits the housing
//   clack    the keycap's own dry plastic clack
//   release  the key springing back up, `delay` seconds after bottom-out
//   stab     an extra low thud for Space and Enter (stabilised keys)
//   bell     a typewriter's bell when you press Enter
//
// Gains are roughly 0 to 1, `hz` is in hertz, times are in seconds. Try a change with
// the ▶ button in Settings while `npm run dev` is running.

export type KeyboardProfile = {
  id: string;
  name: string;
  detail: string;
} & ({ samples: number } | SynthLayers);

interface SynthLayers {
  top?: { gain: number; hz: number };
  click?: { gain: number; hz: number; onRelease: number };
  bump?: { gain: number; hz: number };
  body: { gain: number; hz: number; q: number; brightness: number; len: number; delay: number };
  knock?: { gain: number; hz: number };
  clack: { gain: number; hz: number };
  release: { gain: number; hz: number; delay: number };
  stab?: number;
  bell?: boolean;
}

export const KEYBOARDS: KeyboardProfile[] = [
  {
    id: "clicky",
    name: "Clicky (blue switches)",
    detail: "A crisp click on every press and release",
    click: { gain: 1, hz: 4600, onRelease: 0.5 },
    body: { gain: 0.22, hz: 1100, q: 2.5, brightness: 3600, len: 0.03, delay: 0.011 },
    clack: { gain: 0.16, hz: 2400 },
    release: { gain: 0.08, hz: 1300, delay: 0.08 },
    stab: 0.3,
  },
  {
    id: "tactile",
    name: "Tactile (brown switches)",
    detail: "A soft bump, then a firm, muted press",
    top: { gain: 0.08, hz: 3600 },
    bump: { gain: 0.35, hz: 1900 },
    body: { gain: 0.38, hz: 850, q: 2.6, brightness: 3000, len: 0.038, delay: 0.012 },
    knock: { gain: 0.06, hz: 340 },
    clack: { gain: 0.26, hz: 2400 },
    release: { gain: 0.16, hz: 1050, delay: 0.085 },
    stab: 0.25,
  },
  {
    id: "thocky",
    name: "Deep (linear switches)",
    detail: "A smooth press and a deep, rounded “thock”",
    top: { gain: 0.12, hz: 3800 },
    body: { gain: 0.5, hz: 680, q: 3, brightness: 2400, len: 0.045, delay: 0.008 },
    knock: { gain: 0.09, hz: 300 },
    clack: { gain: 0.32, hz: 2600 },
    release: { gain: 0.11, hz: 950, delay: 0.085 },
  },
  {
    id: "typewriter",
    name: "Typewriter",
    detail: "Type bars striking paper, and a bell on Enter",
    top: { gain: 0.1, hz: 3000 },
    body: { gain: 0.55, hz: 1250, q: 2, brightness: 5200, len: 0.05, delay: 0.022 },
    knock: { gain: 0.07, hz: 900 },
    clack: { gain: 0.6, hz: 2100 },
    release: { gain: 0.12, hz: 700, delay: 0.1 },
    stab: 0.35,
    bell: true,
  },
  {
    id: "laptop",
    name: "Laptop (quiet)",
    detail: "Low, soft taps that stay out of the way",
    body: { gain: 0.2, hz: 1500, q: 1.4, brightness: 4200, len: 0.022, delay: 0.004 },
    clack: { gain: 0.12, hz: 3000 },
    release: { gain: 0.05, hz: 1700, delay: 0.07 },
  },
  {
    id: "leopold",
    name: "Leopold FC660M (MX Brown)",
    detail: "Recorded keys with a crisp clack and a light release",
    samples: 12,
  },
  {
    id: "rainy75",
    name: "Rainy 75",
    detail: "Recorded keys with a softer, deeper sound",
    samples: 12,
  },
];

export const DEFAULT_KEYBOARD = "clicky";

export function keyboardById(id: string): KeyboardProfile {
  return KEYBOARDS.find((k) => k.id === id) ?? KEYBOARDS[0];
}
