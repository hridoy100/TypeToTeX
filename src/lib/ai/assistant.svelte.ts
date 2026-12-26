// Runs AI Fix for one compile error at a time and keeps each one's progress
// for the problems list: a built-in rule first, then the language model, and
// every proposal is typeset once in memory to check it before it's offered.
import { api, type Diagnostic } from "../api";
import { app } from "../store.svelte";
import { aiOn, fixName } from "./on";
import { applyProposal, fixable, isWholeDocument, lacksDocument, missingFile, preambleInputs, type Proposal, type Verdict } from "./fix";
import { describeStep, modelStep, ruleFor, ruleStep, type FixJob } from "./engine";
import { canSee, pickModel, pickVisionModel, type Model } from "./models";
import { descriptionStyle, findFigures, isFigureNote, type Figure } from "../tex/figures";
import { drawingOf, picturesOf, wordsIn } from "./figureFiles";

export type FixPhase =
  | "starting"
  | "needs-download"
  | "preparing"
  | "thinking"
  | "checking"
  | "done"
  | "failed"
  | "unavailable";

export interface FixState {
  phase: FixPhase;
  /** 0..1 while a model downloads or loads, when known. */
  progress: number | null;
  progressText: string;
  modelName: string;
  /** For needs-download: how big the download is. */
  downloadSize: string;
  proposal: Proposal | null;
  verdict: Verdict | null;
  /** What went wrong, or why AI Fix can't run. */
  message: string;
  attempt: number;
  /** Something to know about the proposal, such as how it was made. */
  note: string;
  /** A complete document in the project to compile in place of this file. */
  other: string | null;
}

const BLANK: FixState = { phase: "starting", progress: null, progressText: "", modelName: "", downloadSize: "", proposal: null, verdict: null, message: "", attempt: 0, note: "", other: null };

export const fixKey = (d: Diagnostic) => `${d.file ?? ""}:${d.line ?? ""}:${d.message}`;

const stopped = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

class Assistant {
  fixes = $state<Record<string, FixState>>({});
  private running = new Map<string, AbortController>();

  canFix = (d: Diagnostic) => (aiOn() ? fixable(d) || isFigureNote(d) : !!this.known[fixKey(d)]);

  /** With AI off, the errors of the last compile that a built-in rule knows a change for. */
  private known = $state<Record<string, boolean>>({});
  private looks = 0;

  /** Look which errors have a known fix, so the button is only on those. */
  async look(diagnostics: Diagnostic[]) {
    const turn = ++this.looks;
    const known: Record<string, boolean> = {};
    const main = app.mainFile;
    for (const d of main ? diagnostics.filter(fixable) : []) {
      const texts = await this.textsFor(d, main!).catch(() => null);
      if (texts && ruleFor({ target: d, mainFile: main!, texts, files: app.filePaths() })) known[fixKey(d)] = true;
    }
    if (turn === this.looks) this.known = known;
  }

  /**
   * The problems a trial run reports with nothing changed, to compare with. A full compile
   * stops at the first error and a trial doesn't, so its own list won't do.
   */
  private async before(d: Diagnostic, main: string): Promise<Diagnostic[]> {
    const outcome = app.outcome;
    if (this.trial?.outcome !== outcome) this.trial = { outcome, found: api.checkFix(main, app.engine, {}) };
    const found = await this.trial!.found.catch((e) => {
      this.trial = null;
      throw e;
    });
    return found.some((f) => fixKey(f) === fixKey(d)) ? found : [d, ...found];
  }
  private trial: { outcome: typeof app.outcome; found: Promise<Diagnostic[]> } | null = null;

  /** The text of the error's file, the main document and the preamble files it brings in. */
  private async textsFor(d: Diagnostic, main: string): Promise<Record<string, string>> {
    const texts: Record<string, string> = { [main]: await app.textOf(main) };
    if (d.file && !(d.file in texts)) texts[d.file] = await app.textOf(d.file);
    // A preamble kept in its own file says which packages are loaded.
    for (const path of preambleInputs(texts[main])) {
      if (path in texts) continue;
      try {
        texts[path] = await app.textOf(path);
      } catch {
        // Not in the project (a file from TeX Live, or a typo): nothing to read.
      }
    }
    return texts;
  }

  /** Whether this is a figure to describe rather than an error to fix. */
  describes = (d: Diagnostic) => isFigureNote(d);

  stateOf = (d: Diagnostic): FixState | undefined => this.fixes[fixKey(d)];

  private set(key: string, patch: Partial<FixState>) {
    const now = this.fixes[key];
    this.fixes[key] = { ...BLANK, ...now, ...patch };
  }

  stop(d: Diagnostic) {
    const key = fixKey(d);
    this.running.get(key)?.abort();
    this.running.delete(key);
  }

  /** Stop everything and forget what was proposed. */
  clear() {
    for (const control of this.running.values()) control.abort();
    this.running.clear();
    this.fixes = {};
  }

  dismiss(d: Diagnostic) {
    this.stop(d);
    delete this.fixes[fixKey(d)];
  }

  /**
   * Find a fix for `d`. `download` says the user agreed to download a model; `seeImage`, for
   * a figure, asks for a model that looks at it even when its words alone would do.
   */
  async fix(d: Diagnostic, download = false, seeImage = false) {
    const key = fixKey(d);
    this.stop(d);
    const control = new AbortController();
    this.running.set(key, control);
    const { signal } = control;
    this.fixes[key] = { ...BLANK };
    try {
      await this.find(key, d, download, signal, seeImage);
    } catch (e) {
      if (stopped(e) || signal.aborted) {
        delete this.fixes[key];
        return;
      }
      this.set(key, { phase: "failed", message: errorText(e) });
    } finally {
      if (this.running.get(key) === control) this.running.delete(key);
    }
  }

  private async find(key: string, d: Diagnostic, download: boolean, signal: AbortSignal, seeImage = false) {
    const main = app.mainFile;
    if (!main) return this.set(key, { phase: "unavailable", message: `${fixName()} needs a main document. Choose one in Settings.` });
    if (isFigureNote(d)) return this.describe(key, d, main, { download, seeImage: download || seeImage }, signal);
    const texts = await this.textsFor(d, main);
    const engine = app.engine;
    const job: FixJob = {
      target: d,
      mainFile: main,
      texts,
      files: app.filePaths(),
      before: await this.before(d, main),
      checkBuild: (changes) => api.checkFix(main, engine, changes),
      signal,
      onPhase: (phase, attempt) => this.set(key, { phase, attempt }),
    };

    // Only a piece of a document: another file may be the one to compile.
    if (lacksDocument(d, texts[main])) this.set(key, { other: await this.otherDocument(main) });

    // 1. Errors with a sure answer, such as a missing package, need no model.
    const rule = await ruleStep(job);
    if (rule) return this.set(key, { phase: "done", proposal: rule.proposal, verdict: rule.verdict, modelName: "Built-in rule" });

    // A file that isn't in the project: a model would only guess at a path.
    const wanted = missingFile(d);
    if (wanted) return this.set(key, { phase: "failed", message: `There's no file like ${wanted} in this project. Upload it (Files → Upload), or correct its name in the document.` });

    if (!aiOn()) return this.set(key, { phase: "failed", message: "The known fix for this error doesn't work here. With AI features on (Settings, under AI), a language model on your computer can look for one." });

    // 2. Ask the language model, which needs to know where the error is.
    if (!d.file || !d.line) return this.set(key, { phase: "failed", message: "This error doesn't say where it is, so there's nothing to show the model." });
    const model = await pickModel($state.snapshot(app.settings.ai));
    if (!model) return this.set(key, { phase: "unavailable", message: "AI Fix is turned off in Settings." });
    this.set(key, { modelName: model.name });
    if (!(await this.ready(key, model, download))) return;
    if (signal.aborted) throw new DOMException("Stopped", "AbortError");
    const found = await modelStep(job, model);
    if (found) this.set(key, { phase: "done", proposal: found.proposal, verdict: found.verdict });
    else this.set(key, { phase: "failed", message: "The model didn't come up with a usable change. Try again, or pick a larger model in Settings." });
  }

  /** Another file that's a document by itself: the one that brings `file` in, else the first by name (main.tex and the like). */
  private async otherDocument(file: string): Promise<string | null> {
    const usual = ["main.tex", "thesis.tex", "paper.tex", "report.tex"];
    const rank = (p: string) => (usual.indexOf(p) + usual.length + 1) % (usual.length + 1);
    const paths = app.filePaths().filter((p) => p.endsWith(".tex") && p !== file).sort((a, b) => rank(a) - rank(b)).slice(0, 60);
    const whole: string[] = [];
    const name = file.replace(/\.tex$/, "");
    for (const path of paths) {
      const text = await app.textOf(path).catch(() => "");
      if (!isWholeDocument(text)) continue;
      if ([...text.matchAll(/\\(?:input|include|subfile)\s*\{([^}]*)\}/g)].some((m) => normalize(m[1].trim()).replace(/\.tex$/, "") === name)) return path;
      whole.push(path);
    }
    return whole[0] ?? null;
  }

  /** Compile the complete document instead of the file that isn't one. */
  async compileOther(d: Diagnostic) {
    const other = this.stateOf(d)?.other;
    if (!other) return;
    this.dismiss(d);
    app.setMainFile(other);
    await app.compile();
  }

  /** Draft a description for the figure a note is about, from its image or its TikZ code. */
  private async describe(key: string, d: Diagnostic, main: string, { download, seeImage }: { download: boolean; seeImage: boolean }, signal: AbortSignal) {
    if (!d.file || !d.line) return;
    const files = app.filePaths();
    // Every .tex file, for the sentences that refer to the figure.
    const texts: Record<string, string> = {};
    for (const path of [main, d.file, ...files.filter((f) => f.endsWith(".tex"))]) {
      if (!(path in texts)) texts[path] = await app.textOf(path).catch(() => "");
    }
    const figure = findFigures(texts[d.file]).find((f) => f.begin === d.line);
    if (!figure) return this.set(key, { phase: "failed", message: "This figure has changed since the last compile. Compile again, then try." });

    // With alt=, each image gets a description of its own: the first one without, as describeEdit does.
    const single = descriptionStyle(texts[main]) === "alt";
    const lacking = figure.graphics.find((g) => !g.alt);
    const { pictures, unreadable } = await picturesOf(single && lacking ? [lacking] : figure.graphics, main, texts[main], files);
    const words = wordsIn(pictures);
    const image = pictures.length > 0;
    const part = single && figure.graphics.length > 1 ? lacking?.caption ?? `picture ${figure.graphics.indexOf(lacking!) + 1} of ${figure.graphics.length}` : null;
    const drawing = image ? null : await drawingOf(figure, main, files);
    if (!image && !drawing) {
      const message = unreadable
        ? `The model can't look at ${unreadable}: only PDF, PNG, JPEG and SVG images can be shown to it.`
        : "This figure has no image or TikZ drawing for the model to look at.";
      return this.set(key, { phase: "failed", message });
    }

    const settings = $state.snapshot(app.settings.ai);
    // A model that can see, if one is ready. Else, for a PDF with words in it, the usual text
    // model reading those words, so nothing big has to be downloaded. Else offer the download.
    let model = image ? await pickVisionModel(settings) : await pickModel(settings);
    let showImage = image;
    let note = "";
    if (image && model && !seeImage && words && !(await canSee(settings, model))) {
      const reader = await pickModel(settings);
      if (reader && (await reader.readiness().catch(() => null))?.state !== "unavailable") {
        model = reader;
        showImage = false;
        note = "Written from the words printed in the figure, without seeing it: check what it says about shapes, trends and colours.";
      }
    }
    if (!model) return this.set(key, { phase: "unavailable", message: "AI Fix is turned off in Settings." });
    this.set(key, { modelName: model.name, note });
    if (!(await this.ready(key, model, download))) return;
    if (signal.aborted) throw new DOMException("Stopped", "AbortError");
    let problem = "";
    const before = await this.before(d, main);
    const job = (look: boolean) => ({
      target: d,
      mainFile: main,
      texts,
      files,
      before,
      checkBuild: (changes: Record<string, string>) => api.checkFix(main, app.engine, changes),
      signal,
      onPhase: (phase: "thinking" | "checking", attempt: number) => this.set(key, { phase, attempt }),
      onRejected: (why: string) => (problem = why),
      images: look ? pictures.map((p) => p.image) : [],
      part,
      drawing,
      words,
    });
    let found = await describeStep(job(showImage), model);
    // A model that looked but stated things the figure's own words contradict: the words alone,
    // with the usual model, are the safer description.
    if (!found && showImage && words) {
      const reader = await pickModel(settings);
      const usable = reader && reader !== model && ["ready", "downloading"].includes((await reader.readiness().catch(() => null))?.state ?? "");
      if (reader && usable && (await this.ready(key, reader, false))) {
        this.set(key, { modelName: reader.name, note: `${model.name} described things the figure doesn't show, so this was written from the words printed in it instead: check what it says about shapes, trends and colours.` });
        found = await describeStep(job(false), reader);
      }
    }
    if (found) this.set(key, { phase: "done", proposal: found.proposal, verdict: found.verdict });
    else this.set(key, { phase: "failed", message: `The model didn't write a usable description${problem ? `: ${problem.replace(/\. [A-Z].*$/, "")}` : ""}. Try again, or pick another model in Settings.` });
  }

  /** Get the model ready, or record what the user has to do first. True when it can be used. */
  private async ready(key: string, model: Model, download: boolean): Promise<boolean> {
    const r = await model.readiness();
    switch (r.state) {
      case "unavailable":
        this.set(key, { phase: "unavailable", message: r.reason });
        return false;
      case "download":
        if (!download) {
          this.set(key, { phase: "needs-download", downloadSize: r.size });
          return false;
        }
        break;
      case "downloading":
      case "ready":
        break;
    }
    // A model that's downloaded still has to be loaded onto the GPU, which takes a moment.
    this.set(key, { phase: "preparing", progress: null, progressText: "" });
    await model.prepare((progress, text) => this.set(key, { progress, progressText: text ?? "" }));
    return true;
  }

  /** Put the proposal into the source, save and compile. */
  async apply(d: Diagnostic) {
    const key = fixKey(d);
    const p = this.fixes[key]?.proposal;
    if (!p || !app.mainFile) return;
    const main = app.mainFile;
    const texts: Record<string, string> = { [p.file]: await app.textOf(p.file) };
    if (!(main in texts)) texts[main] = await app.textOf(main);
    const changes = applyProposal($state.snapshot(p) as Proposal, main, texts);
    if (!changes) {
      this.set(key, { phase: "failed", message: `The file changed since this fix was made. Run ${fixName()} again.` });
      return;
    }
    delete this.fixes[key];
    let show: { path: string; line: number } | undefined;
    if (p.file && p.original.length + p.replacement.length) {
      // A \usepackage line added above the change moves it down.
      const lines = (t: string) => t.split("\n").length;
      const shift = p.file === main && changes[main] !== undefined
        ? lines(changes[main]) - lines(texts[main]) - (p.replacement.length - p.original.length)
        : 0;
      show = { path: p.file, line: p.start + shift };
    }
    await app.applyChanges(changes, show);
  }
}

function errorText(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (/out of memory|device lost|GPUDevice/i.test(text)) return "The GPU ran out of memory for this model. Pick a smaller model in Settings.";
  if (text === "cancelled") return "The check was stopped by another compile. Try again.";
  return text;
}

export const assistant = new Assistant();

/** A project path with "./" and "dir/../" taken out. */
function normalize(path: string): string {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && out.length) out.pop();
    else out.push(part);
  }
  return out.join("/");
}
