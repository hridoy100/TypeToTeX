// Heart, a natural voice to download: the Kokoro model, which the app runs on this computer
// (src-tauri/src/heart.rs). Each sentence is worked out while the one before is heard.
import { api } from "../api";
import type { Voice } from "./speaker";
import list from "./heart.json";

export const HEART: Voice = { id: list.id, name: "Heart", language: "en-US", by: "heart", usual: false };

const RATE = 24000;
/** For turning text into sounds; the app keeps the others to itself. */
const OURS = list.files.map((f) => f.file).filter((f) => !/^(?:model_|af_)/.test(f));

/** What's said for a text, piece by piece. */
interface Speech { parts: Promise<number[][]>; sounds: Array<Promise<AudioBuffer>> }

class Heart {
  size = list.files.reduce((n, f) => n + f.size, 0);
  /** Null where it can't run: in a browser, without the app. */
  status = $state.raw<Awaited<ReturnType<typeof api.heartStatus>>>(null);
  /** Bytes that arrived of a download under way. */
  arrived = $state<number | null>(null);
  private worker: Promise<Worker> | null = null;
  private waiting = new Map<number, { resolve: (parts: number[][]) => void; reject: (e: Error) => void }>();
  private asks = 0;
  private audio: AudioContext | null = null;
  private made = new Map<string, Speech>();
  /** The end of the queue: the app works out one piece at a time. */
  private busy: Promise<unknown> = Promise.resolve();
  private playing: { stop: () => void } | null = null;
  private turn = 0;
  private hearing: Promise<unknown> | null = null;

  /** Whether it's there to be used. */
  async look(): Promise<boolean> {
    this.status = await api.heartStatus();
    return !!this.status?.ready;
  }

  async download() {
    if (this.arrived !== null) return;
    this.arrived = this.status?.stored ?? 0;
    try {
      await (this.hearing ??= api.onModelProgress((p) => {
        if (p.id === HEART.id && this.arrived !== null) this.arrived = p.done;
      }));
      await api.modelDownload(HEART.id);
    } finally {
      this.arrived = null;
      await this.look().catch(() => {});
    }
  }
  stopDownload() {
    return api.modelStopDownload(HEART.id);
  }
  async delete() {
    this.hush();
    void this.worker?.then((w) => w.terminate()).catch(() => {});
    this.worker = null;
    await api.modelDelete(HEART.id);
    await this.look();
  }

  private start(): Promise<Worker> {
    return (this.worker ??= (async () => {
      const files = Object.fromEntries(await Promise.all(OURS.map(async (name) => [name, await api.heartFile(name)] as const)));
      const worker = new Worker(new URL("./sounds.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<{ id: number; parts?: number[][]; error?: string }>) => {
        const ask = this.waiting.get(data.id);
        this.waiting.delete(data.id);
        if (data.parts) ask?.resolve(data.parts);
        else ask?.reject(new Error(data.error));
      };
      worker.onerror = (e) => {
        for (const ask of this.waiting.values()) ask.reject(new Error(e.message));
        this.waiting.clear();
        this.worker = null;
      };
      worker.postMessage({ files }, Object.values(files));
      return worker;
    })().catch((e) => {
      this.worker = null;
      throw e;
    }));
  }

  private async partsOf(text: string): Promise<number[][]> {
    const worker = await this.start();
    return new Promise((resolve, reject) => {
      const id = ++this.asks;
      this.waiting.set(id, { resolve, reject });
      worker.postMessage({ id, text });
    });
  }

  private speech(text: string, speed: number): Speech {
    const key = `${speed} ${text}`;
    let speech = this.made.get(key);
    if (!speech) {
      speech = { parts: this.partsOf(text), sounds: [] };
      speech.parts.catch(() => this.made.delete(key));
      this.made.set(key, speech);
      // The one being said, the next, and a few to go back to.
      for (const old of this.made.keys()) if (this.made.size > 6) this.made.delete(old);
    }
    return speech;
  }

  private sound(speech: Speech, parts: number[][], i: number, speed: number): Promise<AudioBuffer> {
    return (speech.sounds[i] ??= (() => {
      const turn = this.turn;
      const made = this.busy.then(async () => {
        // Skipped while it waited for its turn.
        if (turn !== this.turn) throw new Skipped();
        const samples = new Int16Array(await api.heartSpeak(parts[i], speed));
        const buffer = this.context().createBuffer(1, Math.max(1, samples.length), RATE);
        const out = buffer.getChannelData(0);
        for (let k = 0; k < samples.length; k++) out[k] = samples[k] / 32768;
        return buffer;
      });
      this.busy = made.catch(() => {
        delete speech.sounds[i];
      });
      return made;
    })());
  }

  private context(): AudioContext {
    return (this.audio ??= new AudioContext());
  }

  /** Work out the beginning of what comes next, once what's being said now is ready. */
  prepare(text: string, speed: number) {
    const turn = this.turn;
    const speech = this.speech(text, speed);
    const last = this.now;
    void (async () => {
      await last;
      const parts = await speech.parts;
      if (turn === this.turn && parts.length) await this.sound(speech, parts, 0, speed);
    })().catch(() => {});
  }
  /** Settles when all of the text being said has its sound. */
  private now: Promise<unknown> = Promise.resolve();

  async speak(text: string, speed: number): Promise<boolean> {
    const turn = this.turn;
    const speech = this.speech(text, speed);
    const context = this.context();
    void context.resume();
    let done = () => {};
    this.now = new Promise<void>((r) => (done = r));
    try {
      const parts = await speech.parts;
      for (let i = 0; i < parts.length; i++) {
        if (turn !== this.turn) return false;
        const buffer = await this.sound(speech, parts, i, speed);
        if (turn !== this.turn) return false;
        if (i + 1 < parts.length) this.sound(speech, parts, i + 1, speed).catch(() => {});
        else done();
        if (!(await this.play(context, buffer))) return false;
      }
      return turn === this.turn;
    } catch (e) {
      if (e instanceof Skipped || turn !== this.turn) return false;
      throw e;
    } finally {
      done();
    }
  }

  private play(context: AudioContext, buffer: AudioBuffer): Promise<boolean> {
    return new Promise((resolve) => {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.onended = () => {
        this.playing = null;
        resolve(true);
      };
      this.playing = {
        stop: () => {
          source.onended = null;
          source.stop();
          this.playing = null;
          resolve(false);
        },
      };
      source.start();
    });
  }

  hush() {
    this.turn++;
    this.playing?.stop();
  }
}

class Skipped extends Error {}

export const heart = new Heart();
