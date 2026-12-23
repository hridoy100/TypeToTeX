// The "From a picture" dialog: a model copies the table or formula in a picture, TeX
// typesets the copy to compare with the picture, and it goes in where the cursor was. Or the
// picture itself goes in as a figure.
import { api, type Diagnostic } from "../api";
import { app } from "../store.svelte";
import { aiOn } from "../ai/on";
import { newErrors } from "../newErrors";
import { croppedPage, plainPicture } from "../ai/images";
import { loadedPackages, packagesUsed, preambleInputs } from "../ai/fix";
import { pickVisionModel } from "../ai/models";
import { ModelRun } from "../ai/run.svelte";
import { imagePdf } from "./imagePdf";
import { packagesFor } from "../tables/table";
import { TOLERANCE, overflow, tableDocument, withPackages } from "../tables/preview";
import {
  EQUATION_SYSTEM, EQUATION_USER, TABLE_SYSTEM, TABLE_USER, equationLatex, equationProblem, figureFloat, freeLabel, insertAt, readEquation,
  readTable, tableFloat, tableLatex, type Reading,
} from "./reading";

export type Kind = "table" | "equation" | "image";

/** Longest side of the picture given to a model, in pixels; browser models size it further. */
const SIDE = 1600;

class Pictures {
  isOpen = $state(false);
  picture = $state.raw<{ blob: Blob; url: string } | null>(null);
  kind = $state<Kind | null>(null);
  table = $state<Reading | null>(null);
  formula = $state("");
  numbered = $state(true);
  caption = $state("");
  /** Where the picture is saved, for "image". */
  file = $state("");
  /** The copy as typeset. */
  proof = $state.raw<{ url: string; over: number } | null>(null);
  soFar = $state(0);
  busy = $state("");
  problem = $state("");
  check = $state.raw<{ state: "checking" } | { state: "ok" } | { state: "errors"; errors: Diagnostic[] } | null>(null);
  added = $state.raw<string[]>([]);
  run = new ModelRun();

  private path = "";
  private at = 0;
  private source = "";
  private texts: Record<string, string> = {};
  private loaded: string[] = [];
  private changes: Record<string, string> | null = null;
  private line = 1;
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.run.onRetry((download) => void this.read(download));
  }

  get latex(): string {
    if (this.kind === "table" && this.table) return tableLatex($state.snapshot(this.table) as Reading, this.loaded.includes("multirow"));
    if (this.kind === "equation" && this.formula.trim()) return equationLatex(this.formula.trim(), this.numbered);
    return "";
  }
  get fileProblem(): string {
    if (this.kind !== "image") return "";
    const name = this.file.trim();
    if (!/^[A-Za-z0-9_][A-Za-z0-9_./-]*\.(png|jpe?g|pdf)$/.test(name) || name.includes("..") || name.includes("//")) return "Use letters, numbers, - and _, ending in .png, .jpg or .pdf.";
    return app.filePaths().some((f) => f.toLowerCase() === name.toLowerCase()) ? "There's already a file with this name." : "";
  }
  get canInsert(): boolean {
    if (this.busy || this.problem || this.run.busy) return false;
    return this.kind === "image" ? !this.fileProblem : this.check?.state === "ok" && !!this.changes;
  }

  /** Open the dialog for the cursor's place in a file, with a picture if there is one. */
  async open(path: string, blob: Blob | null = null) {
    this.close();
    const seq = ++this.seq;
    this.path = path;
    this.at = app.selection.to;
    this.isOpen = true;
    const main = app.mainFile;
    if (!main) return void (this.problem = "Choose a main document in Settings first.");
    this.source = await app.textOf(path);
    this.texts = app.openTexts();
    this.texts[main] ??= await app.textOf(main);
    this.loaded = loadedPackages(this.texts[main]);
    for (const p of preambleInputs(this.texts[main])) this.loaded.push(...loadedPackages(await app.textOf(p).catch(() => "")));
    if (seq === this.seq && blob) await this.take(blob);
  }

  /** Use this picture. */
  async take(blob: Blob) {
    const seq = this.seq;
    try {
      const plain = await plainPicture(blob, SIDE);
      if (seq !== this.seq) return;
      this.reset();
      if (this.picture) URL.revokeObjectURL(this.picture.url);
      // Kept as it came for "image"; TeX reads PNG and JPEG only.
      const own = blob.type === "image/png" || blob.type === "image/jpeg" ? blob : await plainPicture(blob, 4096);
      this.picture = { blob: own, url: URL.createObjectURL(plain) };
      this.plain = plain;
      if (!aiOn()) this.choose("image");
    } catch {
      this.problem = "This picture can't be read. Use a PNG, JPEG, WebP or GIF.";
    }
  }
  private plain: Blob | null = null;

  /** What the picture holds: the model starts reading, or the picture is put in as it is. */
  choose(kind: Kind) {
    this.reset();
    this.kind = kind;
    if (kind === "image") this.file = this.freeName();
    else void this.read(false);
  }

  private async read(download: boolean) {
    const { kind, plain } = this;
    if (!plain || !kind || kind === "image") return;
    this.soFar = 0;
    const isTable = kind === "table";
    const reply = await this.run.use(
      pickVisionModel,
      (model, signal) => model.chat({
        system: isTable ? TABLE_SYSTEM : EQUATION_SYSTEM,
        user: isTable ? TABLE_USER : EQUATION_USER,
        images: [plain],
        temperature: 0,
        exact: true,
        maxTokens: isTable ? 2500 : 700,
        onText: (text) => (this.soFar = (text.match(/<\/tr>/gi) ?? []).length),
        signal,
      }),
      download,
    );
    if (reply === undefined || this.kind !== kind) return;
    if (isTable) {
      this.table = readTable(reply);
      if (!this.table) return this.run.fail("The model found no table in this picture. Crop the picture to the table and try again.");
    } else {
      this.formula = readEquation(reply);
      if (!this.formula) return this.run.fail("The model found no formula in this picture. Crop the picture to the formula and try again.");
    }
    await this.update();
  }

  setCell(index: number, text: string) {
    if (!this.table) return;
    this.table.cells[index].text = text;
    this.later();
  }
  setFormula(text: string) {
    this.formula = text;
    this.later();
  }
  /** Typeset again once typing rests. */
  later() {
    this.changes = null;
    this.check = null;
    this.seq++;
    clearTimeout(this.timer);
    if (this.kind !== "image") this.timer = setTimeout(() => void this.update(), 600);
  }

  /** Typeset the copy alone, then the whole document with it. */
  private async update() {
    const main = app.mainFile;
    const { latex, kind } = this;
    if (!main || !latex) return;
    const seq = ++this.seq;
    const current = () => seq === this.seq;
    this.changes = null;
    this.check = null;
    this.problem = kind === "equation" ? equationProblem(this.formula) : "";
    if (this.problem) return;
    try {
      this.busy = "Typesetting it…";
      const packages = this.packages(latex);
      const preamble = withPackages(this.texts[main], packages, this.loaded);
      const alone = kind === "equation" ? equationLatex(this.formula.trim(), false) : latex;
      const document = preamble && tableDocument(preamble, { float: null, setup: "" }, alone, false);
      if (!document) throw new Error("The main document has no \\begin{document}, so this can't be typeset.");
      const { pdf, log } = await api.typeset(main, app.engine, document);
      const page = pdf && (await croppedPage(pdf));
      if (!current()) return;
      if (this.proof) URL.revokeObjectURL(this.proof.url);
      this.proof = page ? { url: URL.createObjectURL(page.image), over: overflow(log) } : null;
      this.busy = "";

      this.check = { state: "checking" };
      const label = kind === "table" ? freeLabel("tab", this.caption, Object.values(this.texts)) : "";
      const text = kind === "table" ? tableFloat(latex, this.caption.trim(), label) : latex;
      const put = insertAt(this.source, this.at, text, kind === "table");
      const changes: Record<string, string> = { [this.path]: put.source };
      const base = changes[main] ?? this.texts[main];
      const loaded = withPackages(base, packages, this.loaded);
      if (loaded === null) throw new Error("The packages this needs couldn't be added to the main document.");
      if (loaded !== base) changes[main] = loaded;
      const after = await newErrors(main, this.texts, changes);
      if (!current()) return;
      this.added = packages.filter((p) => loaded.includes(`\\usepackage{${p}}`) && !base.includes(`\\usepackage{${p}}`));
      this.line = put.line + (this.path === main ? this.added.length : 0);
      this.changes = changes;
      this.check = after.length ? { state: "errors", errors: after } : { state: "ok" };
    } catch (e) {
      if (!current()) return;
      this.busy = "";
      this.check = null;
      const why = e instanceof Error ? e.message : String(e);
      this.problem = why === "cancelled" ? "The preview was stopped by another compile. Change something to try again." : why;
    }
  }

  get tooWide(): number {
    return this.proof && this.proof.over > TOLERANCE ? Math.round(this.proof.over) : 0;
  }

  private packages(latex: string): string[] {
    return [...new Set([...packagesFor(latex), ...packagesUsed(latex).filter((p) => p !== "array" && p !== "multirow")])];
  }

  /** Put it into the document, save and compile. */
  async insert() {
    const main = app.mainFile;
    if (!this.canInsert || !main) return;
    const { path, source, at } = this;
    if ((await app.textOf(path)) !== source || (await app.textOf(main)) !== (path === main ? source : this.texts[main])) {
      this.problem = "The document changed while this was open. Close this and try again.";
      return;
    }
    if (this.kind !== "image") {
      const { changes, line } = this;
      this.close();
      await app.applyChanges(changes!, { path, line });
      return;
    }
    const file = this.file.trim();
    const base = withPackages(this.texts[main], ["graphicx"], this.loaded);
    if (!this.picture || base === null) return;
    const { blob } = this.picture;
    const text = figureFloat(file, this.caption.trim(), freeLabel("fig", this.caption, Object.values(this.texts)));
    try {
      const pdf = file.endsWith(".pdf") ? new Blob([(await imagePdf(new Uint8Array(await blob.arrayBuffer()), true)) as BlobPart]) : null;
      await api.writeBinary(file, pdf ?? blob);
    } catch (e) {
      this.problem = `The picture couldn't be saved: ${e instanceof Error ? e.message : String(e)}`;
      return;
    }
    const put = insertAt(source, at, text, true);
    const changes: Record<string, string> = { [path]: put.source };
    const loaded = withPackages(changes[main] ?? this.texts[main], ["graphicx"], this.loaded)!;
    const grew = loaded !== (changes[main] ?? this.texts[main]);
    if (grew) changes[main] = loaded;
    this.close();
    await app.refreshTree();
    await app.applyChanges(changes, { path, line: put.line + (grew && path === main ? 1 : 0) });
  }

  close() {
    this.reset();
    this.isOpen = false;
    if (this.picture) URL.revokeObjectURL(this.picture.url);
    this.picture = null;
    this.plain = null;
    this.caption = "";
  }

  private get ownExtension() {
    return this.picture?.blob.type === "image/jpeg" ? "jpg" : "png";
  }
  /** Whether "image" is saved as a PDF. */
  get asPdf() {
    return this.file.trim().endsWith(".pdf");
  }
  set asPdf(on: boolean) {
    this.file = this.file.trim().replace(/(\.[A-Za-z]+)?$/, `.${on ? "pdf" : this.ownExtension}`);
  }

  private reset() {
    this.seq++;
    clearTimeout(this.timer);
    this.run.stop();
    if (this.proof) URL.revokeObjectURL(this.proof.url);
    this.proof = null;
    this.kind = null;
    this.table = null;
    this.formula = this.problem = this.busy = "";
    this.changes = null;
    this.check = null;
    this.added = [];
  }

  /** A free name in the folder the project keeps its figures in. */
  private freeName(): string {
    const files = app.filePaths();
    const folders = ["figures", "figs", "fig", "images", "img", "graphics"];
    const folder = folders.find((d) => files.some((f) => f.startsWith(`${d}/`))) ?? "figures";
    const ext = this.ownExtension;
    let n = 1;
    while (files.some((f) => f.toLowerCase() === `${folder}/picture-${n}.${ext}`)) n++;
    return `${folder}/picture-${n}.${ext}`;
  }
}

export const pictures = new Pictures();
