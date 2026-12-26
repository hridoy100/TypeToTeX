// Live editing in the app: connects a Session to the open files, the network and
// GitHub. One of these runs while a shared project is open.
import { tick } from "svelte";
import { api, onTogether, type Address, type Peer, type SyncReport, type TogetherEvent } from "../api";
import { app } from "../store.svelte";
import { isEditable } from "../paths";
import { Session, type Cursor, type Host, type Kept, type Message, type SharedFile } from "./session";
import type { Mark } from "../suggest/marks";
import { changesBetween, type Change } from "./text";

/** Someone connected right now. */
export interface Person { id: string; login: string; path: string | null }
export interface NamedCursor extends Cursor { login: string }

/** Messages longer than this go in pieces; the way to the Chrome extension has a limit. */
const PIECE = 150_000;
const LONGEST = 64_000_000;
const SAVE_AFTER = 500;
const KEPT_FILE = ".typetotex/live.json";

/** Shared history is kept in the project folder, so closing the app loses no one's place. */
const keepStore = {
  read: async (): Promise<Kept[]> => JSON.parse(await api.readFile(KEPT_FILE)),
  write: (kept: Kept[]) => api.writeFile(KEPT_FILE, JSON.stringify(kept)),
};

class Together implements Host {
  people = $state<Person[]>([]);
  /** Goes up when someone's cursor moved; `cursors` has them. */
  moved = $state(0);
  /** Why live editing isn't running, or null. */
  error = $state<string | null>(null);
  /** Where this app can be reached, for the check-in on GitHub. */
  address: Address | null = null;

  private session: Session | null = null;
  private known = new Map<string, Peer>();
  private bases: Record<string, string> = {};
  private pieces = new Map<string, string>();
  private stopListening: (() => void) | null = null;
  private run = 0;

  /** Ask for a check of who is here, for a sync, and for new comments: set by collab. */
  onUnknown: () => void = () => {};
  onSync: () => void = () => {};
  onComments: () => void = () => {};

  /** Begin for the project that is open now. */
  async start() {
    this.stop();
    const run = ++this.run;
    this.stopListening = onTogether((e) => { if (run === this.run) this.heard(e); });
    try {
      const session = new Session(this);
      this.bases = await api.bases();
      const kept = await keepStore.read().catch(() => []);
      if (run !== this.run) return session.close();
      this.session = session;
      app.share = this;
      await session.restore(kept);
    } catch (e) {
      if (run === this.run) this.error = String(e);
      return;
    }
    // Finding a relay can take a few seconds; nothing waits for that.
    void this.goOnline(run);
  }

  private async goOnline(run: number) {
    try {
      const address = await api.togetherStart();
      if (run !== this.run) return;
      this.address = address;
      this.error = null;
      this.onUnknown();
    } catch (e) {
      if (run === this.run) this.error = String(e);
    }
  }

  /** Put everything on disk before the project closes. */
  async finish() {
    await this.saveNow();
    this.stop();
  }

  stop() {
    this.run++;
    if (!this.session && !this.address) return;
    this.stopListening?.();
    clearTimeout(this.saveTimer);
    this.session?.close();
    this.session = null;
    this.address = null;
    this.people = [];
    this.known.clear();
    this.pieces.clear();
    this.cursorAt = null;
    if (app.share === this) app.share = null;
    void api.togetherStop().catch(() => {});
  }

  /** The people who are checked in on GitHub now. */
  meet(peers: Peer[]) {
    if (!this.address) return;
    const reachable = peers.filter((p) => p.live);
    for (const p of reachable) this.known.set(p.live!.id, p);
    void api.togetherMeet(reachable.map((p) => p.live!)).catch(() => {});
  }

  private heard(e: TogetherEvent) {
    const session = this.session;
    if (!session) return;
    switch (e.kind) {
      case "unknown": return this.onUnknown();
      case "up":
        if (!this.known.has(e.id)) return;
        this.people = [...this.people.filter((p) => p.id !== e.id), { id: e.id, login: this.login(e.id), path: null }];
        session.up(e.id);
        for (const path of app.openPaths) if (isEditable(path)) void session.share(path);
        this.cursorChanged(200);
        return;
      case "down":
        this.pieces.delete(e.id);
        this.people = this.people.filter((p) => p.id !== e.id);
        session.down(e.id);
        this.onSync(); // someone else may have to sync the files now
        return;
      case "message": {
        const text = (this.pieces.get(e.id) ?? "") + e.data.slice(1);
        if (e.data[0] === "+") {
          if (text.length < LONGEST) this.pieces.set(e.id, text);
          return;
        }
        this.pieces.delete(e.id);
        const m = JSON.parse(text) as Message;
        if (m.t === "cursor") this.people = this.people.map((p) => (p.id === e.id ? { ...p, path: m.path } : p));
        session.receive(e.id, m, this.login(e.id));
      }
    }
  }

  private login = (id: string) => this.known.get(id)?.login ?? "";

  // ---------- For the store and the editor ----------

  has = (path: string) => !!this.session?.has(path);
  isShared = (path: string) => !!this.session?.isShared(path);
  /** A file was opened. */
  opened(path: string) { void this.session?.share(path); }
  edited(path: string, text: string, changes?: Change[], marks?: Mark[]) {
    this.session?.edited(path, text, changes, marks);
    this.saveSoon(path);
  }
  renamedHere(from: string, to: string) { this.session?.renamed(from, to); }
  removedHere(path: string) { this.session?.removed(path); }
  atOnce(path: string, work: () => void) { this.session ? this.session.atOnce(path, work) : work(); }
  markedHere(path: string, marks: Mark[], settled: Iterable<string>) { this.session?.mark(path, marks, settled); }
  commentsChangedHere() { this.session?.tellComments(); }

  cursors(path: string): NamedCursor[] {
    return (this.session?.cursors(path) ?? []).map((c) => ({ ...c, login: this.login(c.peer) }));
  }
  /** Where someone's cursor is: the file and the line. */
  whereIs(id: string): { path: string; line: number } | null {
    const path = this.people.find((p) => p.id === id)?.path;
    if (!path) return null;
    const at = this.session?.cursors(path).find((c) => c.peer === id);
    return { path, line: at ? (app.openText(path) ?? "").slice(0, at.head).split("\n").length : 1 };
  }

  private cursorAt: { path: string | null; anchor: number; head: number } | null = null;
  private cursorTimer: ReturnType<typeof setTimeout> | undefined;
  pointAt(path: string | null, anchor: number, head: number) {
    this.cursorAt = { path, anchor, head };
    this.cursorChanged(60);
  }
  private cursorChanged(wait: number) {
    if (!this.people.length) return;
    this.cursorTimer ??= setTimeout(() => {
      this.cursorTimer = undefined;
      if (this.cursorAt) this.session?.pointAt(this.cursorAt.path, this.cursorAt.anchor, this.cursorAt.head);
    }, wait);
  }

  // ---------- Saving ----------

  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private unsaved = new Set<string>();
  /** Shared files are saved as they change: co-authors' edits have to be here to compile. */
  private saveSoon(path: string) {
    if (!this.isShared(path)) return;
    this.unsaved.add(path);
    this.saveTimer ??= setTimeout(() => void this.saveNow(), SAVE_AFTER);
  }
  private async saveNow() {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const paths = [...this.unsaved];
    this.unsaved.clear();
    const fresh = paths.some((p) => !app.filePaths().includes(p));
    for (const p of paths) await app.save(p);
    if (fresh) await app.refreshTree();
    await this.keep();
  }
  private keep() {
    if (this.session) return keepStore.write(this.session.keep()).catch(() => {});
  }

  /** Two-way sync with GitHub, joining the histories of files that were edited live. */
  async sync(): Promise<{ report: SyncReport; done: () => Promise<void> }> {
    const session = this.session!;
    const merge: string[] = [];
    let files: Record<string, SharedFile> = {};
    let all: SyncReport | null = null;
    const pulled = new Set<string>();
    for (let round = 0; round < 4; round++) {
      if (app.filePaths().some(session.has)) session.absorb(await api.liveStates());
      await app.saveAll();
      // What reached the text during the save is not on disk yet; those files wait.
      const what = session.forSync((path, text) => app.isDirty(path) || app.openText(path) !== text, merge);
      files = what.files;
      const report = await api.githubSync(what);
      this.bases = await api.bases();
      for (const p of [...report.downloaded, ...report.merged]) pulled.add(p);
      all = all ? together(all, report) : report;
      if (!report.unsettled.length) break;
      merge.push(...session.takeIn(report.unsettled));
    }
    const report = all!;
    return {
      report,
      done: async () => {
        await tick(); // the editor has taken in what came down
        if (session !== this.session) return;
        session.synced([...pulled], report.uploaded.length > 0, files);
        await this.keep();
      },
    };
  }

  // ---------- Host ----------

  get me() { return this.address?.id ?? "~"; }
  canEdit = () => app.canEdit;
  role = (peer: string) => this.known.get(peer)?.role ?? "view";

  async text(path: string): Promise<string | null> {
    if (!app.buffers[path]) {
      if (!app.filePaths().includes(path)) return null;
      await app.load(path);
    }
    return app.openText(path) ?? null;
  }
  // A file whose version on disk is still in question doesn't include GitHub's yet.
  base = (path: string) => (app.conflicts.some((c) => c.path === path) ? undefined : this.bases[path]);
  baseText = async (path: string) => (await api.baseText(path)).replace(/\r\n?/g, "\n");
  history = async (path: string, blob: string) => (await api.liveStates())[path]?.find((v) => v.blob === blob) ?? null;

  received(path: string, text: string, changes: Change[]) {
    const now = app.openText(path);
    app.receive(path, text, changes.length ? changes : changesBetween(now ?? "", text));
    this.unsaved.add(path);
    this.saveTimer ??= setTimeout(() => void this.saveNow(), SAVE_AFTER);
  }
  marksOf = (path: string) => app.suggest?.marksOf(path) ?? [];
  marked(path: string) {
    const live = this.session?.marks(path);
    if (live) app.suggest?.adopt(path, live.marks, live.known, live.settled);
  }
  renamed(from: string, to: string) { void app.takeRename(from, to); }
  removed(path: string) { void app.takeRemoval(path); }
  askSync() { this.onSync(); }
  send(to: string | null, m: Message) {
    const text = JSON.stringify(m);
    for (let at = 0; at < text.length; at += PIECE) {
      const last = at + PIECE >= text.length;
      const data = (last ? "." : "+") + text.slice(at, at + PIECE);
      // One at a time, so that they arrive in order.
      this.sending = this.sending.then(() => api.togetherSend(to, data)).catch(() => {});
    }
  }
  private sending: Promise<void> = Promise.resolve();
  cursorsMoved() { this.moved++; }
  commentsChanged() { this.onComments(); }
}

function together(a: SyncReport, b: SyncReport): SyncReport {
  const both = <K extends "uploaded" | "downloaded" | "deletedRemote" | "deletedLocal" | "merged" | "setAside">(k: K) => [...new Set([...a[k], ...b[k]])];
  return { ...b, uploaded: both("uploaded"), downloaded: both("downloaded"), deletedRemote: both("deletedRemote"), deletedLocal: both("deletedLocal"), merged: both("merged"), setAside: both("setAside") };
}

export const sharing = new Together();
