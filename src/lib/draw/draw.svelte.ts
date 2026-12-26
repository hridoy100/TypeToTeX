// The "Draw a figure" dialog: a model works out what's in the figure from a description, the
// app draws it, TeX typesets it to look at, and it can be changed by asking before it goes in
// where the cursor was, as LaTeX.
import { api, type Diagnostic } from "../api";
import { app } from "../store.svelte";
import { newErrors } from "../newErrors";
import { croppedPage } from "../ai/images";
import { loadedPackages, loadedTikzLibraries, packagesUsed, preambleInputs } from "../ai/fix";
import { pickAnswerer, type Model } from "../ai/models";
import { ModelRun } from "../ai/run.svelte";
import { TOLERANCE, overflow, tableDocument, withPackages } from "../tables/preview";
import { freeLabel, insertAt } from "../pictures/reading";
import { descriptionStyle, escapeLatex } from "../tex/figures";
import { parseLog } from "../tex/diagnostics";
import { arrange, chartLatex, diagramLatex, drawnFloat, inWords, librariesFor, packagesForDrawing, withLibraries } from "./latex";
import { escapesTex } from "./safe";
import {
  CHART_SCHEMA, CHART_SYSTEM, DIAGRAM_SCHEMA, DIAGRAM_SYSTEM, FREE_SYSTEM, drawPrompt, leftOut, readChart, readDiagram, readFree,
  type Kind, type Plan, type Read,
} from "./plan";

/** A figure as drawn: from a plan, or as the model wrote it. */
interface Drawn { kind: Kind; plan: Plan | null; code: string }

/** Tries for one figure: a small model often gets it right once told what was wrong. */
const TRIES = 3;
/** Width there is to begin with, in cm; TeX then says if a column is narrower. */
const ROOM = 12;
const PT_PER_CM = 28.45;

class Draw {
  isOpen = $state(false);
  kind = $state<Kind>("diagram");
  description = $state("");
  /** What to change about the figure that's there. */
  request = $state("");
  caption = $state("");
  drawn = $state.raw<Drawn | null>(null);
  proof = $state.raw<{ url: string; over: number } | null>(null);
  busy = $state("");
  problem = $state("");
  /** Numbers in the description that the chart doesn't show. */
  missing = $state.raw<number[]>([]);
  check = $state.raw<{ state: "checking" } | { state: "ok" } | { state: "errors"; errors: Diagnostic[] } | null>(null);
  added = $state.raw<string[]>([]);
  run = new ModelRun();

  private path = "";
  private at = 0;
  private source = "";
  private texts: Record<string, string> = {};
  private loaded: string[] = [];
  private libraries: string[] = [];
  private changes: Record<string, string> | null = null;
  private line = 1;
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Figures before the last changes, to go back to. */
  private before = $state.raw<Drawn[]>([]);
  /** Everything the person has written, which is where a chart's numbers may come from. */
  private said = "";
  private changing = false;

  constructor() {
    this.run.onRetry((download) => void this.ask(download, this.changing));
  }

  get canInsert(): boolean {
    return !this.busy && !this.run.busy && this.check?.state === "ok" && !!this.changes;
  }
  get canGoBack(): boolean {
    return this.before.length > 0 && !this.run.busy;
  }
  get tooWide(): number {
    return this.proof && this.proof.over > TOLERANCE ? Math.round(this.proof.over) : 0;
  }

  /** Open the dialog for the cursor's place in a file; selected text is the description to begin with. */
  async open(path: string) {
    this.close();
    const seq = ++this.seq;
    this.path = path;
    const { from, to } = app.selection;
    this.at = to;
    this.isOpen = true;
    const main = app.mainFile;
    if (!main) return void (this.problem = "Choose a main document in Settings first.");
    const source = await app.textOf(path);
    const texts = app.openTexts();
    texts[main] ??= await app.textOf(main);
    const all = [texts[main]];
    for (const p of preambleInputs(texts[main])) all.push(await app.textOf(p).catch(() => ""));
    if (seq !== this.seq) return;
    [this.source, this.texts] = [source, texts];
    this.loaded = all.flatMap(loadedPackages);
    this.libraries = all.flatMap(loadedTikzLibraries);
    if (from < to) this.description = source.slice(from, to).trim();
  }

  choose(kind: Kind) {
    if (kind === this.kind) return;
    this.forget();
    this.kind = kind;
  }

  /** Draw it from the description, or change what's there. */
  start(change = false) {
    if (!this.description.trim() || (change && !this.request.trim())) return;
    void this.ask(false, change);
  }

  private async ask(download: boolean, change: boolean) {
    const main = app.mainFile;
    if (!main) return;
    this.changing = change;
    const { kind, description, request } = this;
    const from = change ? this.drawn : null;
    if (change && !from) return;
    const said = change ? `${this.said}\n${request}` : description;
    const seq = ++this.seq;
    clearTimeout(this.timer);
    this.busy = this.problem = "";
    const found = await this.run.use(pickAnswerer, (model, signal) => this.think(model, signal, main, { kind, description, request, from, said }), download);
    if (seq !== this.seq || !found) return;
    if (typeof found === "string") return this.run.fail(found);
    if (from) {
      this.before = [...this.before, from];
      this.request = "";
    } else this.before = [];
    this.said = said;
    this.drawn = found;
    await this.update();
  }

  /** The figure, or in words why there is none. */
  private async think(model: Model, signal: AbortSignal, main: string, a: { kind: Kind; description: string; request: string; from: Drawn | null; said: string }): Promise<Drawn | string> {
    const { kind, description, from, said } = a;
    const change = from ? { current: from.plan ? JSON.stringify(from.plan) : from.code, request: a.request } : undefined;
    let problem = "";
    for (let i = 0; i < TRIES; i++) {
      const reply = await model.chat({
        system: kind === "diagram" ? DIAGRAM_SYSTEM : kind === "chart" ? CHART_SYSTEM : FREE_SYSTEM,
        user: drawPrompt({ description, change, problem }),
        schema: kind === "diagram" ? DIAGRAM_SCHEMA : kind === "chart" ? CHART_SCHEMA : undefined,
        temperature: i ? 0.5 : 0.2,
        maxTokens: 3000,
        signal,
      });
      if (signal.aborted) throw new DOMException("Stopped", "AbortError");
      const read: Read<Plan | string> = kind === "diagram" ? readDiagram(reply) : kind === "chart" ? readChart(reply, said) : readFree(reply);
      if (read.plan === null) {
        problem = read.problem;
        continue;
      }
      if (typeof read.plan !== "string") return { kind, plan: read.plan, code: read.plan.kind === "diagram" ? diagramLatex(read.plan, ROOM) : chartLatex(read.plan) };
      // Its own TikZ may not work: let TeX say so.
      const document = this.document(main, read.plan);
      const { pdf, log } = document ? await api.typeset(main, app.engine, document) : { pdf: null, log: "" };
      const error = parseLog(log).find((d) => d.severity === "error");
      if (pdf && !error) return { kind, plan: null, code: read.plan };
      problem = error ? `TeX stopped at it with "${error.message}"` : "TeX made nothing of it";
    }
    if (kind === "chart" && /aren't in the description|no values/.test(problem)) {
      return "A chart needs its values, and the model may not make them up. Write them in the description, or paste rows from a table, and try again.";
    }
    return `The model didn't manage this figure: ${problem}. Describe it in other words or in less detail, or choose a stronger model in Settings.`;
  }

  /** Go back to the figure before the last change. */
  back() {
    const last = this.before.at(-1);
    if (!last) return;
    this.before = this.before.slice(0, -1);
    this.drawn = last;
    void this.update();
  }

  setCaption(text: string) {
    this.caption = text;
    if (!this.drawn) return;
    this.changes = null;
    this.check = null;
    this.seq++;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.update(), 600);
  }

  /** The main document with what a drawing needs, or null when it has no preamble. */
  private preamble(main: string, code: string): string | null {
    const packages = [...packagesForDrawing(code), ...packagesUsed(code).filter((p) => p !== "xcolor")]; // TikZ loads colours itself.
    const base = withPackages(main, [...new Set(packages)], this.loaded);
    const plots = packages.includes("pgfplots") && !this.loaded.includes("pgfplots");
    return base === null ? null : withLibraries(base, librariesFor(code), this.libraries, plots);
  }
  private document(main: string, code: string): string | null {
    const preamble = this.preamble(this.texts[main], code);
    return preamble && tableDocument(preamble, { float: null, setup: "" }, code, false);
  }

  /** Typeset the figure alone, then the whole document with it. */
  private async update() {
    const main = app.mainFile;
    let drawn = this.drawn;
    if (!main || !drawn) return;
    const seq = ++this.seq;
    const current = () => seq === this.seq;
    this.changes = null;
    this.check = null;
    this.problem = "";
    this.missing = drawn.plan?.kind === "chart" ? leftOut(drawn.plan, this.said) : [];
    try {
      const unsafe = escapesTex(drawn.code);
      if (unsafe) throw new Error(`The figure has ${unsafe} in it, which isn't allowed. Describe it without that.`);
      this.busy = "Typesetting it…";
      let result = { pdf: null as Uint8Array | null, log: "" };
      let room = ROOM;
      for (let i = 0; i < 3; i++) {
        const document = this.document(main, drawn.code);
        if (!document) throw new Error("The main document has no \\begin{document}, so this can't be typeset.");
        result = await api.typeset(main, app.engine, document);
        if (!current()) return;
        const over = overflow(result.log);
        if (over <= TOLERANCE || !Number.isFinite(over) || drawn.plan?.kind !== "diagram") break;
        // A narrow column: turn the diagram or make it smaller.
        room = Math.min(room, arrange(drawn.plan, room).laid.width) - over / PT_PER_CM - 0.1;
        if (room < 3) break;
        drawn = { ...drawn, code: diagramLatex(drawn.plan, room) };
      }
      this.drawn = drawn;
      const page = result.pdf && (await croppedPage(result.pdf));
      if (!current()) return;
      if (this.proof) URL.revokeObjectURL(this.proof.url);
      this.proof = page ? { url: URL.createObjectURL(page.image), over: overflow(result.log) } : null;
      this.busy = "";

      this.check = { state: "checking" };
      const caption = this.caption.trim();
      const words = drawn.plan && descriptionStyle(this.texts[main]) === "description" ? escapeLatex(inWords(drawn.plan)) : null;
      const put = insertAt(this.source, this.at, drawnFloat(drawn.code, caption, freeLabel("fig", caption, Object.values(this.texts)), words), true);
      const changes: Record<string, string> = { [this.path]: put.source };
      const base = changes[main] ?? this.texts[main];
      const loaded = this.preamble(base, drawn.code);
      if (loaded === null) throw new Error("The packages this needs couldn't be added to the main document.");
      if (loaded !== base) changes[main] = loaded;
      const errors = await newErrors(main, this.texts, changes);
      if (!current()) return;
      this.added = packagesForDrawing(drawn.code).filter((p) => loaded.includes(`\\usepackage{${p}}`) && !base.includes(`\\usepackage{${p}}`));
      this.line = put.line + (this.path === main ? loaded.split("\n").length - base.split("\n").length : 0);
      this.changes = changes;
      this.check = errors.length ? { state: "errors", errors } : { state: "ok" };
    } catch (e) {
      if (!current()) return;
      this.busy = "";
      this.check = null;
      const why = e instanceof Error ? e.message : String(e);
      this.problem = why === "cancelled" ? "The preview was stopped by another compile. Change something to try again." : why;
    }
  }

  /** Put it into the document, save and compile. */
  async insert() {
    const main = app.mainFile;
    if (!this.canInsert || !main) return;
    const { path, source, changes, line } = this;
    if ((await app.textOf(path)) !== source || (await app.textOf(main)) !== (path === main ? source : this.texts[main])) {
      this.problem = "The document changed while this was open. Copy the LaTeX below, or close this and try again.";
      return;
    }
    this.close();
    await app.applyChanges(changes!, { path, line });
  }

  close() {
    this.forget();
    this.isOpen = false;
    this.description = this.caption = this.request = "";
  }

  private forget() {
    this.seq++;
    clearTimeout(this.timer);
    this.run.stop();
    if (this.proof) URL.revokeObjectURL(this.proof.url);
    this.proof = null;
    this.drawn = null;
    this.before = [];
    this.said = this.busy = this.problem = "";
    this.missing = [];
    this.changes = null;
    this.check = null;
    this.added = [];
  }
}

export const draw = new Draw();
