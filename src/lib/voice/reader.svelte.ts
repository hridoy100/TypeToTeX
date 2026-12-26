// Reading aloud: the paper from the cursor on, a selection, or an answer of the AI. It speaks
// only when asked, so it never talks over a screen reader by itself.
import { app } from "../store.svelte";
import { loadFormulas, type Formula } from "./formula";
import { answerPieces, readPaper, selected, startAt, type Piece, type Place } from "./paper";
import { says } from "./speech";
import { hush, pick, prepare, speak, voices, type Voice } from "./speaker";

export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

const NO_VOICE = "There's no voice on this computer that can read aloud offline. Download Heart in Settings › Sounds, or add one in your system's speech settings (on Linux, install speech-dispatcher and espeak-ng).";

class Reader {
  phase = $state<"idle" | "loading" | "reading" | "paused">("idle");
  /** What's being said. */
  now = $state("");
  /** The sentence in the source that's being read. */
  place = $state.raw<Place | null>(null);
  /** "the paper", "the selection" or "the answer". */
  what = $state("");
  sections = $state(false);
  private pieces: Piece[] = [];
  private at = 0;
  private formula: Formula | null = null;
  /** Bumped by everything that ends what's being said. */
  private turn = 0;

  get active() {
    return this.phase !== "idle";
  }

  /** The shortcut: begin, pause or go on. */
  toggle() {
    if (this.phase === "paused") void this.go();
    else if (this.phase === "reading") this.pause();
    else if (this.phase === "idle") void this.paper();
    else this.stop();
  }

  /** The selection if there is one, else the paper from the cursor or from its beginning. */
  async paper(from: "cursor" | "start" = "cursor") {
    const file = app.active && app.active.endsWith(".tex") ? app.active : null;
    const { from: a, to: b } = app.selection;
    await this.begin(async () => {
      const files: Record<string, string> = {};
      for (const f of app.filePaths()) if (/\.(?:tex|bib|tikz|sty|cls)$/i.test(f)) files[f] = await app.textOf(f).catch(() => "");
      const all = readPaper(files, app.mainFile, file);
      if (from === "cursor" && file && b > a) return { what: "the selection", pieces: selected(all, files, app.mainFile, file, a, b), at: 0 };
      return { what: "the paper", pieces: all, at: from === "start" ? 0 : startAt(all, file, a) };
    });
  }

  async answer(markdown: string) {
    await this.begin(async () => ({ what: "the answer", pieces: answerPieces(markdown), at: 0 }));
  }

  /** A sentence to hear a voice by. */
  async sample() {
    await this.begin(async () => ({ what: "a sample", pieces: [{ place: null, text: (f) => `This is how your paper will sound: ${f("E = mc^2")}.` }], at: 0 }));
  }

  private async begin(find: () => Promise<{ what: string; pieces: Piece[]; at: number }>) {
    this.stop();
    const turn = this.turn;
    this.phase = "loading";
    try {
      const [formula, { what, pieces, at }] = await Promise.all([loadFormulas(), find()]);
      if (turn !== this.turn) return;
      if (!pieces.length) {
        this.stop();
        return app.notify(what === "the selection" ? "There's nothing to read in the selection." : "There's no text to read yet.");
      }
      Object.assign(this, { formula, what, pieces, at, sections: pieces.some((p) => p.heading) });
      await this.go();
    } catch (e) {
      this.fail(turn, e);
    }
  }

  private async go() {
    const turn = ++this.turn;
    this.phase = "reading";
    try {
      const voice = await this.voice();
      if (turn !== this.turn) return;
      if (!voice) throw new Error(NO_VOICE);
      for (; this.at < this.pieces.length; this.at++) {
        const piece = this.pieces[this.at];
        const text = piece.text(this.formula!);
        if (!says(text)) continue;
        this.now = text;
        this.place = piece.place;
        const next = this.pieces.slice(this.at + 1, this.at + 4).map((p) => p.text(this.formula!)).find(says);
        if (next) setTimeout(() => turn === this.turn && prepare(next, voice, app.settings.readSpeed), 0);
        const said = await speak(text, voice, app.settings.readSpeed);
        if (turn !== this.turn) return;
        // Something else on the computer took the voice, such as a screen reader: let it speak.
        if (!said) return void (this.phase = "paused");
      }
      this.stop();
    } catch (e) {
      this.fail(turn, e);
    }
  }

  private fail(turn: number, e: unknown) {
    if (turn !== this.turn) return;
    this.stop();
    app.notify(e instanceof Error ? e.message : String(e), "error");
  }

  async voice(): Promise<Voice | null> {
    return pick(await voices(), app.settings.readVoice, navigator.language);
  }

  pause() {
    if (this.phase !== "reading") return;
    // Going on begins the sentence again, which is easier to follow than half a one.
    this.turn++;
    this.phase = "paused";
    hush();
  }

  stop() {
    this.turn++;
    const speaking = this.phase === "reading";
    this.phase = "idle";
    this.now = this.what = "";
    this.place = null;
    this.pieces = [];
    if (speaking) hush();
  }

  /** To the sentence before or after, or to a section's heading. */
  skip(by: -1 | 1, to: "sentence" | "section" = "sentence") {
    if (this.phase !== "reading" && this.phase !== "paused") return;
    let at = this.at + by;
    while (this.pieces[at] && (to === "section" ? !this.pieces[at].heading : !says(this.pieces[at].text(this.formula!)))) at += by;
    if (at >= this.pieces.length) {
      if (to === "sentence") this.stop();
      return;
    }
    this.jump(Math.max(0, at));
  }

  private jump(at: number) {
    this.at = at;
    const paused = this.phase === "paused";
    this.turn++;
    if (!paused) {
      hush();
      return void this.go();
    }
    this.now = this.pieces[at].text(this.formula!);
    this.place = this.pieces[at].place;
  }

  /** A new voice or speed is heard at once. */
  async change(patch: { readVoice?: string; readSpeed?: number }) {
    await app.updateSettings(patch);
    if (this.phase === "reading") this.jump(this.at);
  }
}

export const reader = new Reader();
