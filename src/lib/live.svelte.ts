// Live preview: the PDF follows the text while it is being typed. The backend
// (src-tauri/src/live.rs) typesets the unsaved text; this decides when to ask it.
import { api, type LiveOutcome } from "./api";
import { app } from "./store.svelte";

/** From a change to asking for a preview. Changes made meanwhile come along. */
const SOON = 60;
/** A pause in the typing this long, and everything is brought up to date. */
const PAUSE = 1500;
/** References can take a few runs to settle; after this many they won't. */
const MOST_RUNS = 3;

/** What a pause still has to sort out after a preview. */
export function unfinished(o: Pick<LiveOutcome, "shown" | "held" | "unsettled" | "slices">): boolean {
  return !o.shown || o.held || o.unsettled || o.slices.length > 0;
}

class LiveStore {
  /** The text doesn't work yet, so the PDF shows some of it as it was, or closes it for now. */
  waiting = $state(false);

  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The preview being made. A change interrupts one that only settles things. */
  private running: "typed" | "settle" | null = null;
  private latest = 0;
  private again: "typed" | "settle" | null = null;
  private lastTyped = 0;
  private settles = 0;
  /** Goes up when the project or the setting changes, so late answers are dropped. */
  private session = 0;
  private bytes = new Map<string, Uint8Array>();
  private following = false;

  get on() {
    return app.settings.livePreview && !!app.project && !!app.mainFile;
  }

  /** Start over: another project, another main file, or the setting was changed. */
  restart() {
    this.session++;
    clearTimeout(this.timer);
    this.waiting = this.following = false;
    this.running = this.planned = null;
    this.again = null;
    this.bytes.clear();
    if (this.on) this.refresh();
    else void api.liveStop().catch(() => {});
  }

  /** The user typed something. */
  typed() {
    if (!this.on) return;
    this.lastTyped = Date.now();
    this.settles = 0;
    if (this.running === "typed") this.again = "typed";
    // The first change sets the time, so the PDF moves along during steady typing too.
    else this.plan("typed", SOON);
  }

  /** Something else changed: files on disk, or the references after a compile. */
  refresh() {
    if (!this.on) return;
    this.settles = 0;
    if (this.running) this.again ??= "settle";
    else if (this.planned !== "typed") this.plan("settle", SOON);
  }

  private planned: "typed" | "settle" | null = null;
  private plan(what: "typed" | "settle", wait: number) {
    if (this.planned === "typed" && what === "typed") return;
    clearTimeout(this.timer);
    this.planned = what;
    this.timer = setTimeout(() => {
      this.planned = null;
      // A compile of everything is under way; it is followed by a refresh.
      if (what === "settle" && app.building) return;
      void this.run(what === "settle");
    }, wait);
  }

  private async run(settle: boolean) {
    const session = this.session;
    const run = ++this.latest;
    const current = () => session === this.session && run === this.latest;
    this.running = settle ? "settle" : "typed";
    try {
      const outcome = await api.livePreview({
        mainFile: app.mainFile!,
        engine: app.engine,
        texts: app.openTexts(),
        active: app.active,
        line: app.cursorLine,
        column: app.cursorColumn,
        settle,
      });
      if (!current() || outcome.stopped) return;
      if (outcome.shown) await this.show(outcome, current);
      if (!current()) return;
      this.waiting = outcome.held || !outcome.shown;
      // Mistakes are listed once the user pauses, not in the middle of a word.
      if (settle || (outcome.shown && !outcome.held && !outcome.slices.length)) app.liveProblems(outcome);
      if (settle) this.settles++;
      const more = settle ? outcome.unsettled && this.settles < MOST_RUNS : unfinished(outcome);
      if (!this.again && more) this.plan("settle", settle ? SOON : Math.max(0, this.lastTyped + PAUSE - Date.now()));
    } catch (e) {
      if (!current()) return;
      if (String(e).includes("Install a TeX distribution")) app.texMissing = true;
      else this.waiting = true;
    } finally {
      if (current()) {
        this.running = null;
        const next = this.again;
        this.again = null;
        if (next) this.plan(next, 0);
      }
    }
  }

  private async show(outcome: LiveOutcome, current: () => boolean) {
    const paths = [outcome.pdf!, ...outcome.slices.map((s) => s.pdf)];
    const read = await Promise.all(paths.map(async (p) => [p, this.bytes.get(p) ?? (await api.readBinary(p))] as const));
    if (!current()) return;
    this.bytes = new Map(read);
    app.showPdf(this.bytes.get(outcome.pdf!)!, outcome.pdf!, outcome.slices.map((s) => ({ ...s, bytes: this.bytes.get(s.pdf)! })));
    if (!outcome.held) void this.follow();
  }

  /** Let the PDF viewer keep the line being typed in view. */
  private async follow() {
    if (this.following || !app.active || Date.now() - this.lastTyped > PAUSE * 2) return;
    this.following = true;
    try {
      const at = { path: app.active, line: app.cursorLine };
      const spot = await app.locate(at.path, at.line).catch(() => null);
      if (spot) app.pdfFollow = { ...spot, ...at };
    } finally {
      this.following = false;
    }
  }
}

export const live = new LiveStore();
