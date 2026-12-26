// The computer's own voices: free, and they work offline. The window's speech synthesis has
// them on Windows and macOS; on Linux the app asks the system's speech service.
import { api } from "../api";
import { heart, HEART } from "./heart.svelte";

export interface Voice {
  id: string;
  name: string;
  language: string;
  /** Whether the window speaks it, the system's speech service, or the voice that was downloaded. */
  by: "window" | "system" | "heart";
  usual: boolean;
}

// The Mac's joke voices, and its robots of long ago.
const NOVELTY = /^(?:Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Deranged|Hysterical|Pipe Organ|Fred|Junior|Kathy|Ralph|Princess|Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/;

interface WindowVoice { name: string; lang: string; voiceURI: string; localService: boolean; default: boolean }

/** The ones worth offering, best first. Voices of an online service are left out: they'd get the paper sent to them. */
export function offered(voices: WindowVoice[]): Voice[] {
  const seen = new Set<string>();
  return voices
    .filter((v) => v.localService && !NOVELTY.test(v.name) && !seen.has(v.voiceURI) && !!seen.add(v.voiceURI))
    .map((v): Voice => ({ id: v.voiceURI, name: v.name, language: v.lang.replace("_", "-"), by: "window", usual: v.default }))
    .sort((a, b) => Number(english(b)) - Number(english(a)) || a.language.localeCompare(b.language) || a.name.localeCompare(b.name));
}

export const english = (v: Voice) => /^en\b/i.test(v.language);

/** The voice to use: the chosen one if it's still there, else an English one, as formulas are said in English. */
export function pick(voices: Voice[], chosen: string, own = "en-US"): Voice | null {
  const speaks = voices.filter(english);
  return voices.find((v) => v.id === chosen)
    ?? speaks.find((v) => v.usual && v.language === own) ?? speaks.find((v) => /premium|enhanced/i.test(v.name)) ?? speaks.find((v) => v.usual)
    ?? speaks.find((v) => v.language === own) ?? speaks.find((v) => v.language === "en-US") ?? speaks[0]
    ?? voices.find((v) => v.usual) ?? voices[0] ?? null;
}

const synth = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);

/** Some systems have their list only a moment after the first request. */
async function windowVoices(): Promise<SpeechSynthesisVoice[]> {
  const s = synth();
  if (!s) return [];
  for (let tries = 0; tries < 10; tries++) {
    const list = s.getVoices();
    if (list.length) return list;
    await new Promise((r) => setTimeout(r, 100));
  }
  return [];
}

let found: Promise<Voice[]> | null = null;

export async function voices(): Promise<Voice[]> {
  const own = (found ??= look().then((list) => {
    // None: look again next time, after one is installed.
    if (!list.length) found = null;
    return list;
  }));
  const ready = await heart.look().catch(() => false);
  return [...(ready ? [HEART] : []), ...(await own)];
}

async function look(): Promise<Voice[]> {
  const own = offered(await windowVoices());
  if (own.length) return own;
  const system = await api.voiceList().catch(() => []);
  const list = system.map((v): Voice => ({ id: v.name, name: v.name, language: v.language, by: "system", usual: false }));
  return list.sort((a, b) => Number(english(b)) - Number(english(a)));
}

/** A voice that doesn't begin within this time won't. */
const PATIENCE = 8000;
let current: { utterance: SpeechSynthesisUtterance; end: (said: boolean) => void } | null = null;
let hushed = 0;

/** Say it, and answer when it's said: false if it was stopped on the way. */
export async function speak(text: string, voice: Voice, speed: number): Promise<boolean> {
  if (voice.by === "system") return api.voiceSpeak(text, voice.id, voice.language, speed);
  if (voice.by === "heart") return heart.speak(text, speed);
  const s = synth()!;
  // Speaking right after a cancel is lost in some browsers.
  const wait = 60 - (Date.now() - hushed);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  return new Promise((resolve, reject) => {
    const utterance = new SpeechSynthesisUtterance(text);
    const own = s.getVoices().find((v) => v.voiceURI === voice.id);
    if (!own) return reject(new Error("That voice isn't on this computer any more. Choose another one in Settings › Sounds."));
    utterance.voice = own;
    utterance.lang = own.lang;
    utterance.rate = speed;
    const timer = setTimeout(() => {
      if (current?.utterance !== utterance) return;
      current = null;
      s.cancel();
      reject(new Error("The voice doesn't answer. Try another one in Settings › Sounds."));
    }, PATIENCE);
    const end = (said: boolean) => {
      clearTimeout(timer);
      if (current?.utterance === utterance) current = null;
      resolve(said);
    };
    utterance.onstart = () => clearTimeout(timer);
    utterance.onend = () => end(true);
    utterance.onerror = (e) => {
      if (e.error === "interrupted" || e.error === "canceled") return end(false);
      clearTimeout(timer);
      current = null;
      reject(new Error("The voice couldn't read this. Try another one in Settings › Sounds."));
    };
    // Kept here as well: some browsers forget an utterance nobody holds, and its end never comes.
    current = { utterance, end };
    s.speak(utterance);
  });
}

/** What comes next, for a voice that needs a moment to work it out. */
export function prepare(text: string, voice: Voice, speed: number) {
  if (voice.by === "heart") heart.prepare(text, speed);
}

export function hush() {
  heart.hush();
  const was = current;
  current = null;
  if (was) {
    hushed = Date.now();
    synth()!.cancel();
    was.end(false);
  } else void api.voiceStop().catch(() => {});
}
