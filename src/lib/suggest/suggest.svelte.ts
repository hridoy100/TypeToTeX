// Track changes in the app: which mode the user is in, the suggested changes of
// every file, and the file in the project folder that keeps them.
//
// That file syncs through GitHub like any other, so suggestions reach co-authors
// who aren't connected. A decision is remembered by the suggestion's id, so two
// versions of the file combine without questions: everything in either of them,
// less what was decided on (sync.rs does the same).
import { api } from "../api";
import { movedPath } from "../paths";
import { app, CHANGES_FILE, type Suggesting } from "../store.svelte";
import { changesBetween, applyTo, type Change } from "../together/text";
import { combine, decide, follow, inOrder, place, read, store, suggestions, track, undone, write, type Mark, type Marked, type Stored } from "./marks";

const SAVE_AFTER = 700;

/** Starts with the time, so that the oldest decisions are forgotten first. */
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const same = (a: Mark[], b: Mark[]) => a.length === b.length && a.every((m, i) => JSON.stringify(m) === JSON.stringify(b[i]));

class Suggest implements Suggesting {
  /** Whether the user's edits become suggestions. */
  reviewing = $state(false);
  /** Files whose text is loaded. */
  private texts = new Map<string, string>();
  marks = $state.raw<Record<string, Mark[]>>({});
  /** The rest of the files, as they are on disk. */
  private stored = $state.raw<Record<string, Stored[]>>({});
  /** The suggestion picked in the editor or the panel. */
  focused = $state<string | null>(null);
  /** Goes up to bring up the Review panel. */
  showPanel = $state(0);
  private settled = new Set<string>();
  private onDisk: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private root: string | null = null;

  /** Every file with suggestions. For files that aren't loaded, `text` is null and places may be out of date. */
  readonly files = $derived.by(() => {
    const open = Object.entries(this.marks).map(([path, marks]) => ({ path, list: suggestions({ text: this.texts.get(path) ?? "", marks }), line: (at: number) => lineOf(this.texts.get(path) ?? "", at) }));
    const rest = Object.entries(this.stored).filter(([p]) => !this.marks[p]).map(([path, marks]) => {
      const list = suggestions({ text: "", marks }).map((s) => ({ ...s, added: marks.filter((m) => s.ids.includes(m.id)).map((m) => m.quote).join("") }));
      return { path, list, line: (at: number) => marks.find((m) => m.from === at)?.line ?? 1 };
    });
    return [...open, ...rest].filter((f) => f.list.length);
  });

  readonly count = $derived(this.files.reduce((n, f) => n + f.list.length, 0));

  get author() {
    return app.github.login ?? "you";
  }
  private get me() {
    return { login: this.author, now: Date.now(), id: newId };
  }

  /** Begin for the project at `root`, or stop for null. */
  async start(root: string | null) {
    clearTimeout(this.timer);
    this.root = root;
    this.texts.clear();
    this.marks = {};
    this.stored = {};
    this.settled.clear();
    this.onDisk = null;
    this.focused = null;
    this.reviewing = !!root && localStorage.getItem(`typetotex.reviewing:${root}`) === "yes";
    if (!root) return;
    for (const path of Object.keys(app.buffers)) this.loaded(path, app.openText(path)!);
    await this.load();
  }

  setReviewing(on: boolean) {
    this.reviewing = on;
    if (this.root) localStorage.setItem(`typetotex.reviewing:${this.root}`, on ? "yes" : "no");
  }

  /** Take in the file on disk: at the start, and when a sync brought a newer one. */
  async load() {
    const root = this.root;
    const json = await api.readFile(CHANGES_FILE).catch(() => null);
    if (json === null || root !== this.root) return;
    this.onDisk = json;
    let book;
    try {
      book = read(json);
    } catch {
      return; // not ours to repair; it is replaced once there is something to write
    }
    for (const id of book.settled) this.settled.add(id);
    this.stored = Object.fromEntries(Object.entries(book.files).map(([p, list]) => [p, list.filter((m) => !this.settled.has(m.id))]));
    for (const path of this.texts.keys()) {
      this.merge(path);
      this.tell(path);
    }
  }

  /** Suggestions on disk that a loaded file doesn't have yet, and decisions made elsewhere. */
  private merge(path: string) {
    const text = this.texts.get(path)!;
    const now = (this.marks[path] ?? []).filter((m) => !this.settled.has(m.id));
    const have = new Set(now.map((m) => m.id));
    const more = (this.stored[path] ?? []).filter((s) => !have.has(s.id) && !this.settled.has(s.id)).flatMap((s) => place(text, s) ?? []);
    this.put(path, text, [...now, ...more]);
  }

  /** `quiet`: this comes from the others. */
  private put(path: string, text: string, marks: Mark[], quiet = false) {
    this.texts.set(path, text);
    marks = inOrder(marks);
    const old = this.marks[path] ?? [];
    if (same(old, marks) && this.marks[path]) return;
    // Removals that were joined or taken back. An addition that was deleted isn't
    // decided: its author may be typing in it at this moment.
    const left = new Set(marks.map((m) => m.id));
    if (!quiet) for (const m of old) if (m.kind === "delete" && !left.has(m.id)) this.settled.add(m.id);
    this.marks = { ...this.marks, [path]: marks };
    if (!old.length && !marks.length) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.write(), SAVE_AFTER);
  }

  // ---------- For the store ----------

  marksOf = (path: string) => this.marks[path] ?? [];
  tell(path: string) {
    if (this.marks[path]) app.share?.markedHere(path, this.marks[path], this.settled);
  }

  loaded(path: string, text: string) {
    this.texts.set(path, text);
    this.merge(path);
  }

  changed(path: string, text: string, by: "me" | "undo" | "other" | "live", changes?: Change[]) {
    const before = this.texts.get(path);
    if (before === undefined) return this.loaded(path, text);
    if (before === text) return;
    if (!changes || applyTo(before, changes) !== text) changes = changesBetween(before, text);
    const marks = this.marks[path] ?? [];
    const next = this.reviewing && (by === "me" || by === "undo") ? track(marks, before, changes, this.me, by === "undo")
      : by === "undo" ? undone(marks, changes, before.length, this.me)
      : follow(marks, changes, before.length);
    this.put(path, text, next, by === "live");
  }

  /** What a shared file's suggestions are now. Ones the others haven't heard of are ours to add. */
  adopt(path: string, live: Mark[], known: string[], settled: string[]) {
    const text = app.openText(path);
    if (text === undefined) return;
    this.texts.set(path, text);
    for (const id of settled) this.settled.add(id);
    const left = (marks: Mark[]) => marks.filter((m) => !this.settled.has(m.id));
    const all = combine(left(live), new Set(known), left(this.marks[path] ?? []));
    this.put(path, text, all, true);
    this.tell(path); // only sends what differs
  }

  moved(from: string, to: string) {
    const move = <T>(all: Record<string, T>) => Object.fromEntries(Object.entries(all).map(([p, x]) => [movedPath(p, from, to), x]));
    this.texts = new Map([...this.texts].map(([p, t]) => [movedPath(p, from, to), t]));
    this.marks = move(this.marks);
    this.stored = move(this.stored);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.write(), SAVE_AFTER);
  }

  closed(path: string) {
    const text = this.texts.get(path);
    if (text === undefined) return;
    this.stored = { ...this.stored, [path]: this.marks[path].map((m) => store(text, m)) };
    this.texts.delete(path);
    const { [path]: _, ...rest } = this.marks;
    this.marks = rest;
  }

  async write() {
    clearTimeout(this.timer);
    if (!this.root || !app.canEdit) return;
    const there = new Set(app.filePaths());
    const files = { ...this.stored };
    for (const [path, marks] of Object.entries(this.marks)) files[path] = marks.map((m) => store(this.texts.get(path)!, m));
    // Files that were renamed or deleted elsewhere take their suggestions with them.
    for (const p of Object.keys(files)) if (!there.has(p)) delete files[p];
    if (this.onDisk === null && !this.settled.size && !Object.values(files).some((f) => f.length)) return;
    const json = write({ files, settled: [...this.settled] });
    if (json === this.onDisk) return;
    this.onDisk = json;
    await api.writeFile(CHANGES_FILE, json).catch((e) => app.notify(`Your suggestions couldn't be saved: ${e}`, "error"));
  }

  // ---------- Deciding ----------

  pick(id: string) {
    this.focused = id;
    this.showPanel++;
  }

  /** The other half of a replacement goes with it. */
  withPartner(path: string, id: string): string[] {
    return suggestions({ text: "", marks: this.marksOf(path) }).find((s) => s.ids.includes(id))?.ids ?? [id];
  }

  async decide(path: string, ids: string[], accept: boolean) {
    if (!app.canEdit) return;
    try {
      if (!this.texts.has(path)) await app.load(path);
    } catch (e) {
      return app.notify(String(e), "error");
    }
    const before = this.texts.get(path)!;
    let now: Marked = { text: before, marks: this.marks[path] ?? [] };
    for (const id of ids) now = decide(now, id, accept);
    for (const id of ids) this.settled.add(id);
    if (ids.includes(this.focused ?? "")) this.focused = null;
    let shown: Promise<void> | null = null;
    const work = () => {
      this.put(path, now.text, now.marks);
      if (now.text !== before) shown = app.replaceText(path, now.text, "other");
      this.tell(path);
    };
    app.share ? app.share.atOnce(path, work) : work();
    await shown;
    if (!app.openPaths.includes(path)) await app.save(path);
    app.onEdited?.();
  }
}

const lineOf = (text: string, at: number) => text.slice(0, at).split("\n").length;

export const suggest = new Suggest();
app.suggest = suggest;
