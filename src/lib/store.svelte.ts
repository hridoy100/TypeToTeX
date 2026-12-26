// App state shared by every component, using Svelte 5 runes.
import { tick } from "svelte";
import { api, type GitHubStatus, type SyncReport, type BuildOutcome, type Difference, type Engine, type Entry, type OpenedProject, type PdfSpot, type ProjectIndex, type LiveOutcome, type LiveSlice, type Settings } from "./api";
import { settledText } from "./conflicts";
import { DEFAULT_AI } from "./ai/settings";
import { isEditable, isWithin, movedPath, viewKind } from "./paths";
import { clampSplit, isLayout } from "./layout";
import { effectiveMode, isCompileMode, type CompileMode } from "./compileModes";
import { keySound, play, setKeyboard, setVolume, WordCounter } from "./sounds";
import { keyboardById } from "./keyboards";
import { rebase, type Change } from "./together/text";
import type { Mark } from "./suggest/marks";
import { arrange, shownAt } from "./pdf/pages";

/** Where suggested changes are kept in the project folder. */
export const CHANGES_FILE = ".typetotex/changes.json";

interface Buffer {
  text: string;
  saved: string;
}

/** Live editing with co-authors, while a shared project is open; see together/together.svelte.ts. */
export interface Sharing {
  has(path: string): boolean;
  isShared(path: string): boolean;
  opened(path: string): void;
  edited(path: string, text: string, changes?: Change[], marks?: Mark[]): void;
  renamedHere(from: string, to: string): void;
  removedHere(path: string): void;
  /** Edits made in `work` reach the others at the same moment. */
  atOnce(path: string, work: () => void): void;
  markedHere(path: string, marks: Mark[], settled: Iterable<string>): void;
  /** Save everything and stop, before the project closes. */
  finish(): Promise<void>;
  sync(): Promise<{ report: SyncReport; done: () => Promise<void> }>;
}

/** Keeps suggested changes with the text they are in; see suggest/suggest.svelte.ts. */
export interface Suggesting {
  /** Begin for the project at `root`, or stop for null. */
  start(root: string | null): Promise<void>;
  /** A sync brought a newer file with suggestions. */
  load(): Promise<void>;
  loaded(path: string, text: string): void;
  /** The text changed: by the user, who may be suggesting, by someone else, or live by a co-author, whose suggestions follow. */
  changed(path: string, text: string, by: "me" | "undo" | "other" | "live", changes?: Change[]): void;
  adopt(path: string, marks: Mark[], known: string[], settled: string[]): void;
  marksOf(path: string): Mark[];
  /** Pass them on to the others, who need the text first. */
  tell(path: string): void;
  moved(from: string, to: string): void;
  closed(path: string): void;
  /** Put them on disk. */
  write(): Promise<void>;
}

export type Notice = { id: number; kind: "info" | "error"; text: string };

/**
 * A file the user has to decide about. "github": it differs from the version on
 * GitHub. "disk": unsaved edits clash with a version that just arrived on disk.
 */
export interface Conflict { path: string; source: "github" | "disk" }

/** A chapter from the live preview, shown in place of its pages of the document. */
export type ShownSlice = LiveSlice & { bytes: Uint8Array };

class AppStore {
  project = $state<OpenedProject | null>(null);
  tree = $state<Entry[]>([]);
  active = $state<string | null>(null);
  openPaths = $state<string[]>([]);
  buffers = $state<Record<string, Buffer>>({});
  settings = $state<Settings>({ recentProjects: [], theme: "white", editorFontSize: 14, wordWrap: true, compileOnSave: true, livePreview: false, compileMode: "full", editorTheme: "typetotex", layout: "side", split: 0.5, pdfDark: true, swapPanes: false, soundTyping: false, soundKeyboard: "clicky", soundSuccess: false, soundError: false, soundMilestones: false, soundVolume: 0.6, readVoice: "", readSpeed: 1, readAnswers: false, liveEditing: true, wordHints: true, ai: DEFAULT_AI });
  /** The document that gets compiled (the one with \documentclass). */
  mainFile = $state<string | null>(null);
  /** Engine chosen for this project; null follows % !TeX program, else pdfLaTeX. */
  engine = $state<Engine | null>(null);
  /** Set when a compile fails because TeX is missing, to offer the setup guide. */
  texMissing = $state(false);
  building = $state(false);
  outcome = $state<BuildOutcome | null>(null);
  /** Latest PDF bytes; replaced (not mutated) on every successful build. */
  pdf = $state.raw<Uint8Array | null>(null);
  /** Newer chapters in it, from the live preview. */
  pdfSlices = $state.raw<ShownSlice[]>([]);
  /** The file `pdf` is from. */
  private pdfPath: string | null = null;
  /** Where the line being typed is in a live preview, for the viewer to keep in sight. */
  pdfFollow = $state.raw<(PdfSpot & { path: string; line: number }) | null>(null);
  /** Called when the user types, and when something else means the live preview is out of date. */
  onTyped: (() => void) | null = null;
  onStale: (() => void) | null = null;
  private typedCount = 0;
  /** Ask the editor to show a line; `seq` makes repeated requests for the same line fire. */
  reveal = $state<{ path: string; line: number; seq: number } | null>(null);
  private revealSeq = 0;
  /** Where the PDF viewer should scroll and flash after a source-to-PDF jump. */
  pdfTarget = $state<(PdfSpot & { seq: number }) | null>(null);
  index = $state.raw<ProjectIndex>({ labels: [], citations: [], macros: [], environments: [] });
  /** The editor's cursor line, kept up to date for SyncTeX and the outline. */
  cursorLine = $state(1);
  /** The cursor's place in that line, from 0. */
  cursorColumn = 0;
  /** The editor's main selection, as offsets into textOf(). */
  selection = $state.raw({ from: 0, to: 0 });
  private rebuildQueued = false;
  private queuedMode: CompileMode | undefined;
  /** Bumped when an open file is reloaded from disk, so the editor can show the new text. */
  diskReload = $state<{ path: string; seq: number; undo?: boolean } | null>(null);
  notices = $state<Notice[]>([]);
  private noticeId = 0;
  /** GitHub account and the open project's repository link. */
  github = $state<GitHubStatus>({ login: null, deviceFlow: false, link: null });
  syncing = $state(false);
  /** Why the last sync failed, or null. */
  syncError = $state<string | null>(null);
  conflicts = $state<Conflict[]>([]);
  share: Sharing | null = null;
  suggest: Suggesting | null = null;
  /** Shows a co-author's edits to an open file; set by the editor. */
  onReceived: ((path: string, changes: Change[]) => void) | null = null;
  /** Called after the user changes files, so background sync can run soon. */
  onEdited: (() => void) | null = null;

  /** What the user may do in this project; unshared projects are always editable. */
  get role() {
    return this.github.link?.role ?? "edit";
  }
  get canEdit() {
    return this.role === "edit";
  }

  /** Whether files can be changed; says why not if they can't. */
  private mayEdit(): boolean {
    if (!this.canEdit) this.notify(this.role === "view" ? "You have view-only access to this project" : "You can comment on this project, but not change its files", "error");
    return this.canEdit;
  }

  isDirty = (path: string) => {
    const b = this.buffers[path];
    return !!b && b.text !== b.saved;
  };

  get anyDirty() {
    return this.openPaths.some(this.isDirty);
  }

  notify(text: string, kind: Notice["kind"] = "info") {
    const id = ++this.noticeId;
    this.notices.push({ id, kind, text });
    setTimeout(() => (this.notices = this.notices.filter((n) => n.id !== id)), kind === "error" ? 6000 : 3000);
  }

  private async attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (e) {
      this.notify(String(e), "error");
      return undefined;
    }
  }

  async loadSettings() {
    const s = await this.attempt(() => api.getSettings());
    if (s) {
      const old = s as Settings & { quickCompile?: boolean };
      const compileMode = isCompileMode(s.compileMode) ? s.compileMode : old.quickCompile ? "draft" : "full";
      this.settings = { ...s, compileMode, layout: isLayout(s.layout) ? s.layout : "side", split: clampSplit(s.split ?? 0.5), pdfDark: s.pdfDark ?? true, swapPanes: !!s.swapPanes, livePreview: !!s.livePreview,
        soundTyping: !!s.soundTyping, soundKeyboard: keyboardById(s.soundKeyboard ?? "").id, soundSuccess: !!s.soundSuccess, soundError: !!s.soundError, soundMilestones: !!s.soundMilestones,
        soundVolume: typeof s.soundVolume === "number" ? Math.min(1, Math.max(0, s.soundVolume)) : 0.6,
        readVoice: s.readVoice ?? "", readSpeed: typeof s.readSpeed === "number" ? Math.min(3, Math.max(0.5, s.readSpeed)) : 1, readAnswers: !!s.readAnswers,
        liveEditing: s.liveEditing ?? true, wordHints: s.wordHints ?? true, ai: { ...DEFAULT_AI, ...s.ai } };
      setVolume(this.settings.soundVolume);
      setKeyboard(this.settings.soundKeyboard);
    }
  }

  async updateSettings(patch: Partial<Settings>) {
    this.settings = { ...this.settings, ...patch };
    if (patch.soundVolume !== undefined) setVolume(patch.soundVolume);
    if (patch.soundKeyboard) setKeyboard(patch.soundKeyboard);
    await this.attempt(() => api.saveSettings($state.snapshot(this.settings)));
  }

  async openProject(path: string) {
    const sharing = this.share;
    await sharing?.finish();
    await this.suggest?.write();
    const opened = await this.attempt(() => api.openProject(path));
    if (!opened) return void (sharing && this.onStillOpen?.());
    this.project = opened;
    this.github = { ...this.github, link: null };
    this.conflicts = [];
    this.syncError = null;
    this.tree = opened.tree;
    this.buffers = {};
    this.openPaths = [];
    this.active = null;
    this.outcome = null;
    this.pdf = null;
    this.pdfSlices = [];
    this.pdfPath = null;
    this.pdfFollow = null;
    const configured = opened.config.mainFile;
    this.mainFile = configured && treeHas(opened.tree, configured) ? configured : findMainFile(opened.tree);
    this.engine = opened.config.engine;
    this.settings.recentProjects = [opened.root, ...this.settings.recentProjects.filter((p) => p !== opened.root)].slice(0, 12);
    this.refreshIndex();
    await this.refreshGitHub(); // before a file opens, so a read-only project never looks editable
    await this.suggest?.start(opened.root);
    if (this.mainFile) {
      await this.openFile(this.mainFile);
      this.compile();
    }
  }

  async refreshGitHub() {
    const status = await this.attempt(() => api.githubStatus());
    if (status) this.github = status;
  }

  /**
   * Two-way sync with the linked repository, then pick up any files that came down.
   * A background sync (`quiet`) only speaks up when the user has something to decide.
   */
  async syncGitHub(quiet = false) {
    if (this.syncing || !this.project) return;
    const root = this.project.root;
    this.syncing = true;
    try {
      await this.saveAll();
      let report: SyncReport;
      let done: (() => Promise<void>) | undefined;
      try {
        if (this.share) ({ report, done } = await this.share.sync());
        else report = await api.githubSync();
      } catch (e) {
        if (this.project?.root !== root) return;
        this.syncError = String(e);
        if (!quiet) this.notify(this.syncError, "error");
        return;
      }
      if (this.project?.root !== root) return; // another project was opened meanwhile
      this.syncError = null;
      const known = new Set(this.conflicts.map((c) => c.path));
      const fresh = report.conflicts.filter((p) => !known.has(p));
      this.conflicts = [...this.conflicts.filter((c) => c.source === "disk" && !report.conflicts.includes(c.path)), ...report.conflicts.map((path) => ({ path, source: "github" as const }))];
      if (!quiet) this.notify(describeSync(report), report.conflicts.length ? "error" : "info");
      else if (fresh.length) this.notify(`You and a co-author changed the same lines of ${fresh.join(", ")}. Choose what to keep.`, "error");
      if (report.setAside.length) this.notify(`Your own changes were kept in ${report.setAside.join(", ")}`);
      // A file a co-author deleted or renamed: close it, unless there are edits in it.
      for (const p of report.deletedLocal) if (this.openPaths.includes(p) && !this.isDirty(p)) this.closeFile(p);
      const touched = [...report.downloaded, ...report.deletedLocal, ...report.merged, ...report.setAside];
      if (touched.length) await this.onDiskChange(touched);
      await done?.();
      await this.refreshGitHub();
    } finally {
      this.syncing = false;
    }
  }

  /** Called when another project couldn't be opened, so this one is shared again. */
  onStillOpen: (() => void) | null = null;

  async closeProject() {
    await this.share?.finish();
    await this.suggest?.write();
    void this.suggest?.start(null);
    this.project = null;
    this.github = { ...this.github, link: null };
    this.conflicts = [];
    this.syncError = null;
    this.mainFile = null;
    this.outcome = null;
    this.pdf = null;
    this.pdfSlices = [];
    this.pdfPath = null;
    this.pdfFollow = null;
    this.tree = [];
    this.buffers = {};
    this.openPaths = [];
    this.active = null;
  }

  async refreshTree() {
    const tree = await this.attempt(() => api.projectTree());
    if (tree) this.tree = tree;
  }

  async openFile(path: string) {
    if (viewKind(path)) {
      // Images and PDFs open read-only in a viewer tab.
      if (!this.openPaths.includes(path)) this.openPaths.push(path);
      this.active = path;
      return;
    }
    if (!isEditable(path)) {
      this.notify(`${path} can't be edited as text`);
      return;
    }
    if (!this.buffers[path] && !(await this.attempt(async () => (await this.load(path), true)))) return;
    if (!this.openPaths.includes(path)) this.openPaths.push(path);
    this.active = path;
    this.share?.opened(path);
  }

  /** Read a file in. Files edited live are kept in `buffers` even without a tab. */
  async load(path: string) {
    const text = await api.readFile(path);
    if (this.buffers[path]) return;
    this.buffers[path] = { text, saved: text };
    this.suggest?.loaded(path, plain(text));
  }

  closeFile(path: string) {
    const i = this.openPaths.indexOf(path);
    if (i < 0) return;
    this.openPaths.splice(i, 1);
    if (!this.share?.has(path)) {
      delete this.buffers[path];
      this.suggest?.closed(path);
      this.conflicts = this.conflicts.filter((c) => c.source !== "disk" || c.path !== path);
    }
    if (this.active === path) this.active = this.openPaths[Math.min(i, this.openPaths.length - 1)] ?? null;
  }

  /** `changes` says what was done to the text, if that's known. By "other" it's never a suggestion. */
  edit(path: string, text: string, changes?: Change[], by: "me" | "undo" | "other" = "me") {
    this.put(path, text);
    this.atOnce(path, () => {
      this.suggest?.changed(path, text, by, changes);
      this.share?.edited(path, text, changes, this.suggest?.marksOf(path));
      this.suggest?.tell(path);
    });
    this.typedCount++;
    this.onTyped?.();
  }

  private put(path: string, text: string) {
    const b = this.buffers[path];
    // The editor works with plain line breaks; keep Windows ones if the file has them.
    if (b) b.text = withBreaksOf(b.saved, text);
  }

  /** A co-author's edit to a file: `text` is all of it now. */
  receive(path: string, text: string, changes: Change[]) {
    this.buffers[path] ??= { text: "", saved: "" }; // a new file
    this.put(path, text);
    this.suggest?.changed(path, text, "live", changes);
    this.onReceived?.(path, changes);
    this.typedCount++;
    this.onStale?.();
  }

  async save(path = this.active) {
    // Without edit access there are still co-authors' edits to save.
    if (!path || !(this.canEdit || this.share?.isShared(path))) return;
    for (let tries = 0; tries < 3; tries++) {
      const b = this.buffers[path];
      if (!b || b.text === b.saved || this.isHeld(path)) return;
      const text = b.text;
      const saved = await this.attempt(() => api.saveFile(path, text, b.saved));
      if (saved === undefined) return;
      if (saved) {
        if (this.buffers[path]) this.buffers[path].saved = text;
        return;
      }
      // A co-author's version (or another program's) got there first: combine, then save that.
      await this.takeDiskVersion(path);
    }
  }

  /** Unsaved edits that clash with the file on disk aren't saved until the user has chosen. */
  private isHeld = (path: string) => this.conflicts.some((c) => c.path === path && c.source === "disk");

  /** Save from a user action; also compiles when that setting is on. */
  async saveAndMaybeCompile(path = this.active) {
    await this.save(path);
    this.onEdited?.();
    this.refreshIndex();
    if (this.settings.compileOnSave) this.compile();
  }

  /** Compile the main document. `mode` overrides the compile-mode setting for this run. */
  async compile(mode: CompileMode = this.settings.compileMode) {
    if (!this.project) return;
    if (this.building) {
      // A compile is running; run once more when it finishes so the newest text is used.
      this.rebuildQueued = true;
      this.queuedMode = mode;
      return;
    }
    const main = this.mainFile ?? (this.active?.endsWith(".tex") ? this.active : null);
    if (!main) return this.notify("Open a .tex file to compile", "error");
    const run = effectiveMode(mode, this.active, main);
    if (mode === "part" && run.mode !== "part") this.notify("Open a chapter file to compile just that file. Compiling the whole document fast instead.");
    await this.saveAll();
    this.building = true;
    const typed = this.typedCount;
    try {
      let outcome: BuildOutcome | undefined;
      try {
        outcome = await api.compile(main, this.engine, run.mode, run.file);
        this.texMissing = false;
      } catch (e) {
        const text = String(e);
        if (text.includes("Install a TeX distribution")) this.texMissing = true;
        else this.notify(text, "error");
        return;
      }
      this.outcome = outcome;
      if (!outcome.cancelled) this.compileSound(outcome.ok);
      if (outcome.pdf && !outcome.cancelled) {
        const bytes = await this.attempt(() => api.readBinary(outcome.pdf!));
        // A live preview of what was typed meanwhile is newer than this.
        if (bytes && !(this.settings.livePreview && this.pdf && typed !== this.typedCount)) this.showPdf(bytes, outcome.pdf, []);
      }
    } finally {
      this.building = false;
    }
    this.onStale?.();
    if (this.rebuildQueued) {
      this.rebuildQueued = false;
      this.compile(this.queuedMode);
    }
  }

  showPdf(bytes: Uint8Array, path: string, slices: ShownSlice[]) {
    this.pdf = bytes;
    this.pdfPath = path;
    this.pdfSlices = slices;
  }

  /** List the problems a live preview found. No sounds, and the drawer stays as it is. */
  async liveProblems(o: LiveOutcome) {
    const project = this.project;
    const typed = this.typedCount;
    const diagnostics = await api.liveProblems(o, this.mainFile!, this.openTexts()).catch(() => null);
    if (!diagnostics || this.project !== project || typed !== this.typedCount || this.building) return;
    const now = this.outcome;
    const same = now && JSON.stringify(now.diagnostics) === JSON.stringify(diagnostics);
    // The same objects as before, so an AI Fix that is open stays with its problem.
    this.outcome = { ok: !diagnostics.some((d) => d.severity === "error"), engine: o.engine, pdf: o.pdf, diagnostics: same ? now.diagnostics : diagnostics, log: o.log, durationMs: o.durationMs, cancelled: false, mode: "live" };
  }

  private lastBuildFailed = false;
  private words = new WordCounter(100);

  /** A chime for a working build (a brighter one when it fixes errors), a soft tone for errors. */
  private compileSound(ok: boolean) {
    if (ok && this.settings.soundSuccess) play(this.lastBuildFailed ? "fixed" : "success");
    if (!ok && this.settings.soundError) play("error");
    this.lastBuildFailed = !ok;
  }

  /** Called for each key pressed in the editor: typing sounds and word milestones. */
  typed(e: KeyboardEvent) {
    const s = this.settings;
    if (s.soundTyping) {
      const kind = keySound(e);
      if (kind) play(kind, e.key.toLowerCase());
    }
    const reached = this.words.key(e);
    if (reached && s.soundMilestones) {
      play("milestone");
      this.notify(`${reached} words written this session. Keep going!`);
    }
  }

  /** Delete all build output and compile everything again. */
  async recompileFromScratch() {
    if (this.building) this.cancelCompile();
    await this.attempt(() => api.cleanBuild());
    await this.compile("full");
  }

  /** Files changed on disk outside TypeToTeX: refresh the tree and reload open files. */
  async onDiskChange(changed: string[]) {
    await this.refreshTree();
    if (changed.includes(CHANGES_FILE)) await this.suggest?.load();
    for (const path of new Set([...this.openPaths, ...Object.keys(this.buffers)])) {
      if (!changed.some((c) => isWithin(path, c))) continue;
      if (viewKind(path)) {
        this.diskReload = { path, seq: ++this.revealSeq };
        continue;
      }
      await this.takeDiskVersion(path);
    }
    if (changed.some((c) => c.endsWith(".tex") || c.endsWith(".bib"))) this.refreshIndex();
    // Open files reach the live preview as they are typed.
    if (changed.some((c) => !this.buffers[c])) this.onStale?.();
  }

  private diskQueue: Promise<void> = Promise.resolve();

  /** Bring a file's version on disk into the editor, keeping unsaved edits. One at a time. */
  takeDiskVersion(path: string): Promise<void> {
    return (this.diskQueue = this.diskQueue.then(() => this.readFromDisk(path)).catch((e) => this.notify(String(e), "error")));
  }

  private async readFromDisk(path: string) {
    const disk = await api.readFile(path).catch(() => null);
    if (disk === null) return; // deleted or unreadable; keep what's open
    for (;;) {
      const b = this.buffers[path];
      if (!b || disk === b.saved) return;
      const mine = b.text;
      let text: string | null = disk;
      if (mine !== b.saved && mine !== disk) {
        text = settledText(await api.mergeText(b.saved, mine, disk));
        // Text that is edited live always combines, as it does between people.
        if (text === null && this.share?.has(path)) text = withBreaksOf(b.saved, rebase(plain(b.saved), plain(mine), plain(disk)));
        if (this.buffers[path]?.text !== mine) continue; // typed meanwhile
      }
      this.conflicts = this.conflicts.filter((c) => c.path !== path || c.source !== "disk");
      if (text === null) {
        this.conflicts.push({ path, source: "disk" });
        this.notify(`${path} changed on disk where you were typing. Choose what to keep.`, "error");
        return;
      }
      this.settle(path, text, disk);
      return;
    }
  }

  /** Put merged text in the editor. `disk` is what the file holds, so later saves start from it. */
  settle(path: string, text: string, disk: string) {
    this.conflicts = this.conflicts.filter((c) => c.path !== path || c.source !== "disk");
    this.buffers[path] = { text, saved: disk };
    this.diskReload = { path, seq: ++this.revealSeq };
    this.atOnce(path, () => {
      this.suggest?.changed(path, plain(text), "other");
      this.share?.edited(path, plain(text), undefined, this.suggest?.marksOf(path));
      this.suggest?.tell(path);
    });
  }

  private atOnce(path: string, work: () => void) {
    this.share ? this.share.atOnce(path, work) : work();
  }

  /** Copy files from elsewhere on disk into a project folder. */
  async importFiles(sources: string[], destDir: string) {
    if (!this.mayEdit()) return;
    const added = await this.attempt(() => api.importFiles(sources, destDir));
    if (!added) return;
    await this.refreshTree();
    this.onEdited?.();
    this.notify(added.length === 1 ? `Added ${added[0]}` : `Added ${added.length} items to ${destDir || "the project"}`);
  }

  /** Move a file or folder into another folder ("" is the project root). */
  async moveInto(path: string, destDir: string) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    const to = destDir ? `${destDir}/${name}` : name;
    if (to === path || isWithin(destDir, path)) return;
    await this.rename(path, to);
  }

  cancelCompile() {
    this.rebuildQueued = false;
    api.cancelCompile();
  }

  /** Every file in the project, for path autocomplete. */
  filePaths(): string[] {
    const out: string[] = [];
    const walk = (entries: Entry[]) => entries.forEach((e) => (e.children ? walk(e.children) : out.push(e.path)));
    walk(this.tree);
    return out;
  }

  async refreshIndex() {
    const index = await api.projectIndex().catch(() => null);
    if (index) this.index = index;
  }

  /** Source to PDF: show where the given line ended up. */
  async syncToPdf(path = this.active, line = this.cursorLine) {
    if (!path || !this.mainFile || !this.pdf) return;
    const spot = await this.attempt(() => this.locate(path, line));
    if (spot) this.pdfTarget = { ...spot, seq: ++this.revealSeq };
    else if (spot === null) this.notify("That line isn't in the PDF yet. Try compiling first.");
  }

  /** Where a source line is in the PDF, counting the pages as they are shown. */
  async locate(path: string, line: number): Promise<PdfSpot | null> {
    const slices = this.pdfSlices;
    const i = slices.findIndex((s) => (path === this.mainFile ? line >= s.from && line < s.to : s.files.includes(path)));
    const spot = await api.syncToPdf(this.mainFile!, path, line, i < 0 ? this.pdfPath : slices[i].pdf);
    if (!spot || !slices.length) return spot;
    const page = shownAt(slices, { slice: i < 0 ? null : i, page: spot.page - 1 });
    return page < 0 ? null : { ...spot, page: page + 1 };
  }

  /** Bumped to ask the PDF viewer for the source of what it is showing. */
  viewToSourceAsk = $state(0);
  syncViewToSource() {
    this.viewToSourceAsk++;
  }

  /** PDF to source: open the file and line that produced this spot. */
  async syncToSource(page: number, x: number, y: number) {
    if (!this.mainFile) return;
    let pdf = this.pdfPath;
    if (this.pdfSlices.length) {
      const from = arrange(page, this.pdfSlices)[page - 1];
      if (from.slice !== null) pdf = this.pdfSlices[from.slice].pdf;
      page = from.page + 1;
    }
    const spot = await this.attempt(() => api.syncToSource(this.mainFile!, page, x, y, pdf));
    if (spot) await this.revealLine(spot.file, spot.line);
  }

  private saveConfig() {
    this.attempt(() => api.saveProjectConfig({ mainFile: this.mainFile, engine: this.engine }));
  }

  /** Every .tex file in the project, for choosing the main document. */
  get texFiles(): string[] {
    const out: string[] = [];
    const walk = (entries: Entry[]) => { for (const e of entries) e.children ? walk(e.children) : e.name.endsWith(".tex") && out.push(e.path); };
    walk(this.tree);
    return out;
  }

  setMainFile(path: string) {
    this.mainFile = path;
    this.saveConfig();
    this.notify(`${path} is now the main document`);
  }

  setEngine(engine: Engine | null) {
    this.engine = engine;
    this.saveConfig();
  }

  async revealLine(path: string, line: number) {
    await this.openFile(path);
    if (this.active === path) this.reveal = { path, line, seq: ++this.revealSeq };
  }

  /** The text of a file as the editor shows it, with plain line breaks: the open one if it is, else what's on disk. */
  async textOf(path: string): Promise<string> {
    return this.openText(path) ?? (await api.readFile(path)).replace(/\r\n?/g, "\n");
  }
  /** The same for an open file only. */
  openText(path: string): string | undefined {
    return this.buffers[path]?.text.replace(/\r\n?/g, "\n");
  }
  /** The text of every open file. */
  openTexts(): Record<string, string> {
    return Object.fromEntries(Object.keys(this.buffers).map((p) => [p, this.openText(p)!]));
  }

  /**
   * Put new text into files from a tool such as AI Fix, then save and compile.
   * Open editors take the change as an edit, so Undo brings the old text back.
   */
  async applyChanges(changes: Record<string, string>, show?: { path: string; line: number }) {
    if (!this.mayEdit()) return;
    // Open the file to show first, so its change arrives as an edit and Undo works.
    if (show) await this.openFile(show.path);
    for (const [path, text] of Object.entries(changes)) {
      if (this.buffers[path]) {
        await this.replaceText(path, text);
        await this.save(path);
      } else {
        await this.attempt(async () => {
          const now = await api.readFile(path);
          if (!(await api.saveFile(path, now.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text, now))) throw `${path} changed meanwhile. Try again.`;
        });
      }
    }
    if (show) await this.revealLine(show.path, show.line);
    this.onEdited?.();
    this.refreshIndex();
    await this.compile();
  }

  /** Put text into the editor as a step of its own that Undo takes back. */
  async replaceText(path: string, text: string, by: "me" | "other" = "me") {
    this.edit(path, text, undefined, by);
    this.diskReload = { path, seq: ++this.revealSeq, undo: true };
    await tick();
  }

  /** Put files back to an earlier version (`before`). */
  async restore(files: Difference[]) {
    for (const { path, before, after } of files) {
      if (!before) {
        await api.deleteEntry(path);
        this.forget(path);
        continue;
      }
      const text = this.buffers[path] && after ? await api.blobText(before) : null;
      if (text === null) await api.restoreFile(path, before);
      else {
        await this.replaceText(path, plain(text), "other");
        await this.save(path);
      }
    }
    await this.onDiskChange(files.filter((f) => f.before).map((f) => f.path));
    this.onEdited?.();
    await this.compile();
  }

  /** Bumped to ask the app to show the AI part of Settings. */
  settingsAsk = $state(0);
  openSettings() {
    this.settingsAsk++;
  }

  async saveAll() {
    for (const p of Object.keys(this.buffers)) await this.save(p);
    await this.suggest?.write();
  }

  async create(path: string, isDir: boolean) {
    if (!this.mayEdit()) return;
    const ok = await this.attempt(async () => (await api.createEntry(path, isDir), true));
    if (!ok) return;
    await this.refreshTree();
    this.onEdited?.();
    if (!isDir) await this.openFile(path);
  }

  async rename(from: string, to: string) {
    if (!this.mayEdit()) return;
    const ok = await this.attempt(async () => (await api.renameEntry(from, to), true));
    if (!ok) return;
    this.moveOpen(from, to);
    this.share?.renamedHere(from, to);
    await this.refreshTree();
    this.onEdited?.();
  }

  /** A co-author renamed or deleted something. */
  async takeRename(from: string, to: string) {
    if (await api.renameEntry(from, to).then(() => true, () => false)) this.moveOpen(from, to);
    await this.refreshTree();
  }
  async takeRemoval(path: string) {
    delete this.buffers[path];
    this.closeFile(path);
    await api.deleteEntry(path).catch(() => {});
    await this.refreshTree();
  }

  private moveOpen(from: string, to: string) {
    const buffers: Record<string, Buffer> = {};
    for (const [p, b] of Object.entries(this.buffers)) buffers[movedPath(p, from, to)] = b;
    this.buffers = buffers;
    this.suggest?.moved(from, to);
    this.openPaths = this.openPaths.map((p) => movedPath(p, from, to));
    if (this.active) this.active = movedPath(this.active, from, to);
    if (this.mainFile) this.mainFile = movedPath(this.mainFile, from, to);
  }

  private forget(path: string) {
    this.share?.removedHere(path);
    for (const p of this.openPaths.filter((p) => isWithin(p, path))) this.closeFile(p);
    for (const p of Object.keys(this.buffers)) if (isWithin(p, path)) delete this.buffers[p];
  }

  async remove(path: string) {
    if (!this.mayEdit()) return;
    const ok = await this.attempt(async () => (await api.deleteEntry(path), true));
    if (!ok) return;
    this.forget(path);
    await this.refreshTree();
    this.onEdited?.();
  }
}

const plain = (text: string) => text.replace(/\r\n?/g, "\n");
const withBreaksOf = (like: string, text: string) => (like.includes("\r\n") ? text.replace(/\r?\n/g, "\r\n") : text);

function treeHas(tree: Entry[], path: string): boolean {
  return tree.some((e) => e.path === path || (e.children ? treeHas(e.children, path) : false));
}

/** What a sync did, in one line. */
export function describeSync(r: SyncReport): string {
  const sent = r.uploaded.length + r.deletedRemote.length;
  const got = r.downloaded.length + r.deletedLocal.length;
  const files = (n: number) => `${n} file${n === 1 ? "" : "s"}`;
  const parts: string[] = [];
  if (sent) parts.push(`sent ${files(sent)}`);
  if (got) parts.push(`received ${files(got)}`);
  if (r.merged.length) parts.push(`combined edits in ${files(r.merged.length)}`);
  let text = parts.length ? `Synced with GitHub: ${parts.join(", ")}.` : r.conflicts.length ? "Synced with GitHub." : "Already up to date with GitHub.";
  if (r.conflicts.length) {
    text += ` You and a co-author changed the same lines of ${r.conflicts.join(", ")}. Choose what to keep.`;
  }
  return text;
}

/** Pick the file to open first: main.tex if present, else the first top-level .tex file. */
export function findMainFile(tree: Entry[]): string | null {
  const top = tree.filter((e) => !e.isDir);
  const preferred = ["main.tex", "thesis.tex", "paper.tex", "report.tex"];
  for (const name of preferred) if (top.some((e) => e.name === name)) return name;
  return top.find((e) => e.name.endsWith(".tex"))?.path ?? null;
}

export const app = new AppStore();
