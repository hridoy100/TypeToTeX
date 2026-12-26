// Live editing with co-authors: what the apps say to each other, and how their
// texts stay the same. Nothing here knows about the window, the network or
// GitHub; those come in through `Host`, so tests can run several people at once.
//
// Each shared file is a Yjs document, in which edits made at the same time
// always combine to the same text for everyone. Two copies of a file can only
// be joined if one of them grew out of the other, so every document notes which
// GitHub versions its text includes ("known"). Documents that start from the same
// GitHub version start in exactly the same way, and simply join. Otherwise an app
// takes over the others' document and puts its own newer edits on top, counted
// from a version that document knows.
//
// A version that reached GitHub some other way (typed on the website, say) is
// added as if one more person had made those edits. Everyone who does that makes
// exactly the same edits by the same made-up person, so they count only once.
//
// While people are connected, one of them (the "keeper") syncs the shared files
// with GitHub for everybody. The others have those edits already.
import * as Y from "yjs";
import { applyTo, changesBetween, rebased, type Change } from "./text";
import { gaps, inTurn, type Mark } from "../suggest/marks";
import type { Role } from "../api";

export interface Host {
  /** This app's id among the connections. */
  readonly me: string;
  canEdit(): boolean;
  role(peer: string): Role;
  /** A file's text here including unsaved edits, with \n line breaks, or null if there is no such file. */
  text(path: string): Promise<string | null>;
  /** The GitHub version (blob id) the file here includes. */
  base(path: string): string | undefined;
  baseText(path: string): Promise<string>;
  /** The editing history published with that version, if it was edited live. */
  history(path: string, blob: string): Promise<LiveState | null>;
  /** Someone else changed a shared file: `text` is all of it now. */
  received(path: string, text: string, changes: Change[]): void;
  /** The suggested changes of a shared file may be others now; `marks` has them. */
  marked(path: string): void;
  /** The suggested changes in the text here. */
  marksOf(path: string): Mark[];
  renamed(from: string, to: string): void;
  removed(path: string): void;
  /** Sync with GitHub soon. */
  askSync(): void;
  send(to: string | null, message: Message): void;
  cursorsMoved(path: string): void;
  commentsChanged(): void;
}

/**
 * A suggested change in a shared document.
 *
 * Yjs keeps for every letter which writer made it. The letters of an addition are
 * made by a writer of its own, listed in the map `writers`, so they stay part of it
 * whatever others do meanwhile. Letters that were in the text before (when
 * suggestions come from the project folder) are listed in `letters` instead, as
 * writer, first number and count.
 *
 * Removed text isn't in the document. Its place is in the map `places`, apart from
 * the text, so that moving it doesn't undo what its author adds to it.
 */
type LiveMark = Pick<Mark, "author" | "at" | "kind" | "text"> & { letters?: [number, number, number][] };
/** Between letters of the shared text instead of at a number. */
interface Place { at: unknown; n: number }

/** The document as it was at a GitHub version. */
interface Version { blob: string; state: string }
/** `sv` says which insertions a document has, `gone` which deletions. */
interface Offer { path: string; id: string; shared: boolean; sv: string; gone: number; known: string[] }
export type Message =
  | { t: "have"; docs: Offer[] }
  | { t: "want"; path: string }
  | { t: "doc"; path: string; id: string; state: string; known: string[]; versions: Version[] }
  | { t: "edit"; path: string; id: string; update: string; known?: string[] }
  | { t: "known"; path: string; id: string; blob: string; sv: string; state?: string }
  | { t: "sync" }
  | { t: "rename"; from: string; to: string }
  | { t: "remove"; path: string }
  | { t: "cursor"; path: string | null; id?: string; anchor?: unknown; head?: unknown }
  | { t: "comments" };

export interface Cursor { peer: string; anchor: number; head: number }

interface Shared {
  /** The GitHub version it started from, or a random name. Documents with the same id can join. */
  id: string;
  doc: Y.Doc;
  text: Y.Text;
  /** Suggested changes by id, or 0 once they are accepted or rejected. */
  marks: Y.Map<LiveMark | 0>;
  places: Y.Map<Place>;
  /** The suggested additions by writer. */
  writers: Y.Map<Pick<Mark, "id" | "author" | "at">>;
  /** The writers that are ours to use, by suggestion. */
  ours: Map<string, number>;
  /** Whether anyone else has had this document. */
  shared: boolean;
  /** GitHub versions the text includes. */
  known: Set<string>;
  /** Versions it will include once the edits up to `sv` are here. */
  soon: { blob: string; sv: Uint8Array }[];
  /** The document at the latest of those versions, newest last. */
  versions: Version[];
}

/** The editing history behind a version on GitHub: how someone who was away joins in exactly. */
export interface LiveState { id: string; blob: string; state: string }
/** What a sync has to know about a shared file; see SharedFile in sync.rs. */
export interface SharedFile { known: string[]; wait: boolean; follow: boolean; merge: boolean; live: { id: string; state: string; text: string } | null }
/** A shared file as kept on this computer between two runs of the app. */
export interface Kept { path: string; id: string; state: string; known: string[]; versions: Version[] }
/**
 * A version on GitHub that came about without live editing, right after version
 * `base`. Null for both when it isn't text or the versions before it are lost.
 */
export interface Outside { path: string; blob: string; base: string | null; text: string | null }

interface Peer {
  docs: Map<string, string>;
  cursor: { path: string; id: string; anchor: Y.RelativePosition; head: Y.RelativePosition } | null;
}

/** Where an edit came from, on Yjs transactions. */
class From { constructor(readonly peer: string) {} }

const encode = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
};
const decode = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const randomId = () => encode(crypto.getRandomValues(new Uint8Array(12)));

/** Whether a document that has seen `have` includes everything up to `need`. */
function includes(have: Uint8Array, need: Uint8Array): boolean {
  const seen = Y.decodeStateVector(have);
  return [...Y.decodeStateVector(need)].every(([client, clock]) => (seen.get(client) ?? 0) >= clock);
}

/** A number for a made-up person, the same on every computer. */
export function personFor(what: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < what.length; i++) h = Math.imul(h ^ what.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

/** The same number for documents in which the same letters were deleted. */
const deletions = (doc: Y.Doc) => personFor(encode(Y.encodeSnapshot(Y.createSnapshot(Y.snapshot(doc).ds, new Map()))));

const VERSIONS_KEPT = 4;
function remember(d: Shared, v: Version | undefined) {
  if (!v || d.versions.some((x) => x.blob === v.blob)) return;
  d.versions = [...d.versions, v].slice(-VERSIONS_KEPT);
}

/** Text files a co-author's app may create or change here. */
export function shareable(path: string): boolean {
  const parts = path.split("/");
  return /\.(tex|ltx|bib|sty|cls|bst|txt|md|tikz|pgf|csv|dat|def|cfg|clo|bbx|cbx|lbx)$/i.test(path) && parts.every((p) => p !== "" && !p.startsWith(".")) && !/[\\:\0]/.test(path);
}

const RETRY = 2500;

export class Session {
  private docs = new Map<string, Shared>();
  private peers = new Map<string, Peer>();
  /** Files being taken over from someone, so two answers don't cross. */
  private joining = new Map<string, number>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private closed = false;
  /** Co-authors whose edits aren't in a commit yet. */
  private typed = new Set<string>();

  constructor(private host: Host) {}

  get connected() {
    return this.peers.size > 0;
  }
  has = (path: string) => this.docs.has(path);
  /** Other people's edits are in this file, so it has to be kept on disk too. */
  isShared = (path: string) => !!this.docs.get(path)?.shared;

  close() {
    this.closed = true;
    this.timers.forEach(clearTimeout);
    for (const d of this.docs.values()) d.doc.destroy();
    this.docs.clear();
    this.peers.clear();
  }

  private later(work: () => void, ms: number) {
    const t = setTimeout(() => { this.timers.delete(t); work(); }, ms);
    this.timers.add(t);
  }

  // ---------- People ----------

  up(peer: string) {
    this.peers.set(peer, { docs: new Map(), cursor: null });
    this.host.send(peer, { t: "have", docs: [...this.docs].map(([path, d]) => this.offer(path, d)) });
  }

  down(peer: string) {
    const path = this.peers.get(peer)?.cursor?.path;
    this.peers.delete(peer);
    // What they were asked for may not come any more.
    this.joining.clear();
    for (const key of this.told.keys()) if (key.startsWith(peer + " ")) this.told.delete(key);
    if (path) this.host.cursorsMoved(path);
  }

  /** Who syncs the shared files for everyone: the lowest id of those who may edit. */
  get keeper(): string | null {
    const able = [...this.peers.keys()].filter((p) => this.host.role(p) === "edit");
    if (this.host.canEdit()) able.push(this.host.me);
    return able.sort()[0] ?? null;
  }

  // ---------- Files ----------

  private offer(path: string, d: Shared): Offer {
    return { path, id: d.id, shared: d.shared, sv: encode(Y.encodeStateVector(d.doc)), gone: deletions(d.doc), known: [...d.known] };
  }

  private install(path: string, id: string, doc: Y.Doc, known: Iterable<string>, shared: boolean): Shared {
    this.docs.get(path)?.doc.destroy();
    const d: Shared = { id, doc, text: doc.getText("text"), marks: doc.getMap("marks"), places: doc.getMap("places"), writers: doc.getMap("writers"), ours: new Map(), shared, known: new Set(known), soon: [], versions: [] };
    this.docs.set(path, d);
    d.text.observe((event, transaction) => {
      if (!(transaction.origin instanceof From)) return;
      const changes: Change[] = [];
      let at = 0;
      for (const step of event.delta) {
        if (step.retain) at += step.retain;
        else {
          const last = changes[changes.length - 1];
          const joined = last && last.to === at ? last : null;
          const change = joined ?? { from: at, to: at, insert: "" };
          if (!joined) changes.push(change);
          if (step.delete) { change.to += step.delete; at += step.delete; }
          else change.insert += step.insert as string;
        }
      }
      if (changes.length && this.docs.get(path) === d) this.host.received(path, d.text.toString(), changes);
    });
    doc.on("afterTransaction", (transaction: Y.Transaction) => {
      if (transaction.origin instanceof From && transaction.changed.size && this.docs.get(path) === d) this.host.marked(path);
    });
    // Passed on to everyone but the sender, so people who can only reach each
    // other through a third still see each other's edits.
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      const from = origin instanceof From ? origin.peer : null;
      for (const p of this.peers.keys()) if (p !== from) this.host.send(p, { t: "edit", path, id: d.id, update: encode(update) });
    });
    return d;
  }

  private starting = new Map<string, Promise<void>>();
  /** Share a file with the people who are connected, unless one of them shares it already. */
  share(path: string): Promise<void> {
    if (this.docs.has(path) || !this.peers.size || !this.host.canEdit() || !shareable(path)) return Promise.resolve();
    const going = this.starting.get(path);
    if (going) return going;
    const work = (async () => {
      const base = this.host.base(path);
      const history = base ? await this.host.history(path, base).catch(() => null) : null;
      const start = base && !history ? await this.host.baseText(path).catch(() => null) : null;
      const text = await this.host.text(path);
      if (text === null || this.docs.has(path) || this.closed) return;
      const doc = new Y.Doc();
      const rooted = (history !== null || start !== null) && base === this.host.base(path) && !this.unsure.has(path);
      if (rooted && history) Y.applyUpdate(doc, decode(history.state));
      else if (!rooted) doc.getText("text").insert(0, text);
      else {
        const mine = doc.clientID;
        doc.clientID = personFor(`start ${base}`);
        doc.getText("text").insert(0, start!);
        doc.clientID = mine;
      }
      const d = this.install(path, rooted ? (history?.id ?? base!) : randomId(), doc, base ? [base] : [], false);
      if (rooted && base) remember(d, { blob: base, state: encode(Y.encodeStateAsUpdate(doc)) });
      doc.transact(() => {
        this.write(d, changesBetween(d.text.toString(), text), this.host.marksOf(path));
        this.host.marked(path);
      });
      this.host.send(null, { t: "have", docs: [this.offer(path, d)] });
    })().finally(() => this.starting.delete(path));
    this.starting.set(path, work);
    return work;
  }

  /** Edits and suggested changes made in `work` reach the others at the same moment. */
  atOnce(path: string, work: () => void) {
    const d = this.docs.get(path);
    if (d) d.doc.transact(work);
    else work();
  }

  /** The file here was edited: `text` is all of it now, `changes` what was done if that's known, `marks` the suggested changes in it. */
  edited(path: string, text: string, changes?: Change[], marks: Mark[] = []) {
    const d = this.docs.get(path);
    if (!d) return void this.share(path);
    const now = d.text.toString();
    if (now === text) return;
    if (!changes || applyTo(now, changes) !== text) changes = changesBetween(now, text);
    this.write(d, changes, marks);
  }

  /** `marks` are the suggested changes in the text as it will be. */
  private write(d: Shared, changes: Change[], marks: Mark[]) {
    let grown = 0;
    const starts = changes.map((c) => {
      const from = c.from + grown;
      grown += c.insert.length - (c.to - c.from);
      return from;
    });
    d.doc.transact(() => {
      let i = changes.length;
      for (const c of [...changes].reverse()) {
        if (c.to > c.from) d.text.delete(c.from, c.to - c.from);
        const start = starts[--i];
        for (let at = 0; at < c.insert.length; ) {
          const m = marks.find((m) => m.kind === "insert" && m.to > start + at && m.from < start + c.insert.length);
          const inside = !!m && m.from <= start + at;
          const end = Math.min(c.insert.length, m ? (inside ? m.to : m.from) - start : Infinity);
          this.writeAs(d, inside ? m : null, () => d.text.insert(c.from + at, c.insert.slice(at, end)));
          at = end;
        }
      }
    });
  }

  /** Write as part of a suggested addition. */
  private writeAs(d: Shared, m: Mark | null, work: () => void) {
    if (!m) return work();
    const me = d.doc.clientID;
    // A new one each time the document is opened: a writer must know all it wrote before.
    let writer = d.ours.get(m.id);
    const first = writer === undefined;
    writer ??= crypto.getRandomValues(new Uint32Array(1))[0];
    d.ours.set(m.id, writer);
    d.doc.clientID = writer;
    try {
      // It introduces itself: what one writer does arrives in order, so nobody sees its letters without this.
      if (first) d.writers.set(String(writer), { id: m.id, author: m.author, at: m.at });
      work();
    } finally {
      d.doc.clientID = me;
    }
  }

  /** The user renamed or deleted a file or folder. */
  renamed(from: string, to: string) {
    for (const path of this.under(from)) this.move(path, to + path.slice(from.length));
    if (this.peers.size) this.host.send(null, { t: "rename", from, to });
  }
  removed(path: string) {
    for (const p of this.under(path)) this.forget(p);
    if (this.peers.size) this.host.send(null, { t: "remove", path });
  }
  private under(path: string) {
    return [...this.docs.keys()].filter((p) => p === path || p.startsWith(path + "/"));
  }
  private move(from: string, to: string) {
    const d = this.docs.get(from)!;
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(d.doc));
    this.forget(from);
    // Under a new name it's a new file for GitHub.
    this.install(to, d.id, copy, [], d.shared);
    for (const p of this.peers.values()) if (p.docs.get(from) === d.id) p.docs.set(to, d.id);
  }
  private forget(path: string) {
    this.docs.get(path)?.doc.destroy();
    this.docs.delete(path);
  }

  // ---------- GitHub ----------

  /**
   * What a sync needs to know about the shared files. The files on disk must hold
   * the shared texts by now; `behind` says which don't. `merge` lists files whose
   * version on GitHub has no history that joins with ours.
   */
  forSync(behind: (path: string, text: string) => boolean = () => false, merge: string[] = []) {
    const keeper = this.keeper;
    const files: Record<string, SharedFile> = {};
    for (const [path, d] of this.docs) {
      const kept = keeper !== null && keeper !== this.host.me && this.peers.get(keeper)?.docs.get(path) === d.id;
      const text = d.text.toString();
      const live = this.host.canEdit() ? { id: d.id, state: encode(Y.encodeStateAsUpdate(d.doc)), text } : null;
      files[path] = { known: [...d.known], wait: kept || behind(path, text), follow: !this.host.canEdit(), merge: merge.includes(path), live };
    }
    return { files, authors: this.typed.size ? [...this.typed] : [] };
  }

  /**
   * Take in edits that reached GitHub while we weren't connected. Returns the files
   * whose current version there is part of ours now.
   */
  absorb(states: Record<string, LiveState[]>): void {
    for (const [path, versions] of Object.entries(states)) {
      const d = this.docs.get(path);
      if (!d) continue;
      for (const v of versions) {
        if (v.id !== d.id || d.known.has(v.blob)) continue;
        d.shared = true;
        Y.applyUpdate(d.doc, decode(v.state), new From(""));
        this.include(path, d, v.blob, v.state);
      }
      this.learn(d);
    }
  }

  private include(path: string, d: Shared, blob: string, state?: string) {
    d.known.add(blob);
    if (state) remember(d, { blob, state });
    if (this.peers.size) this.host.send(null, { t: "known", path, id: d.id, blob, sv: encode(Y.encodeStateVector(d.doc)), state });
  }

  /**
   * Take in versions that others made outside live editing, oldest first. Returns
   * the files it can't be done for, which are left to an ordinary merge.
   */
  takeIn(versions: Outside[]): string[] {
    return versions.flatMap(({ path, blob, base, text }) => {
      const d = this.docs.get(path);
      if (d?.known.has(blob)) return [];
      const from = d?.versions.find((v) => v.blob === base);
      if (!d || !from || text === null) return [path];
      const doc = new Y.Doc();
      Y.applyUpdate(doc, decode(from.state));
      doc.clientID = personFor(`${base} ${blob}`);
      const t = doc.getText("text");
      doc.transact(() => {
        for (const c of changesBetween(t.toString(), text.replace(/\r\n?/g, "\n")).reverse()) {
          t.delete(c.from, c.to - c.from);
          t.insert(c.from, c.insert);
        }
      });
      const state = Y.encodeStateAsUpdate(doc);
      Y.applyUpdate(d.doc, state, new From(""));
      this.include(path, d, blob, encode(state));
      return [];
    });
  }

  /** The files edited with others, to go on from after the app is closed. */
  keep(): Kept[] {
    return [...this.docs].filter(([, d]) => d.shared).map(([path, d]) => ({ path, id: d.id, state: encode(Y.encodeStateAsUpdate(d.doc)), known: [...d.known], versions: d.versions }));
  }

  /** Files with edits of which it isn't known who made them, after a crash for example. */
  private unsure = new Set<string>();
  async restore(kept: Kept[]) {
    for (const k of kept) {
      const text = await this.host.text(k.path);
      const base = this.host.base(k.path);
      // Synced by another program since: its history says nothing about that version.
      if (text === null || !base || !k.known.includes(base) || this.docs.has(k.path) || this.closed) continue;
      const doc = new Y.Doc();
      Y.applyUpdate(doc, decode(k.state));
      if (doc.getText("text").toString() === text) this.install(k.path, k.id, doc, k.known, true).versions = k.versions;
      else this.unsure.add(k.path);
    }
  }

  /**
   * A sync finished, and what it brought down is in the shared texts. `files` is
   * what forSync gave it.
   */
  synced(pulled: string[], sent: boolean, files: Record<string, SharedFile>) {
    if (sent) this.typed.clear();
    for (const [path, d] of [...this.docs]) {
      // Others who are away may take the same change in by themselves, and it would
      // then be there twice. Start afresh when they are back.
      if (!this.peers.size && pulled.includes(path)) { this.forget(path); continue; }
      const blob = this.host.base(path);
      if (!blob || d.known.has(blob)) continue;
      // Merged by ordinary means, the version has no document to stand for it.
      const live = pulled.includes(path) ? null : files[path]?.live;
      this.include(path, d, blob, live?.id === d.id ? live.state : undefined);
    }
  }

  private learn(d: Shared) {
    if (!d.soon.length) return;
    const here = Y.encodeStateVector(d.doc);
    const [ready, waiting] = [d.soon.filter((s) => includes(here, s.sv)), d.soon.filter((s) => !includes(here, s.sv))];
    d.soon = waiting;
    for (const s of ready) d.known.add(s.blob);
    if (ready.length) this.typed.clear(); // the keeper has just committed them
  }

  // ---------- Messages ----------

  /** `login` is who is writing, for the commit's credits. */
  receive(peer: string, m: Message, login: string) {
    const p = this.peers.get(peer);
    if (!p || this.closed) return;
    const mayEdit = this.host.role(peer) === "edit";
    switch (m.t) {
      case "have":
        for (const o of m.docs) this.offered(peer, p, o, mayEdit);
        return;
      case "want": {
        const d = this.docs.get(m.path);
        if (!d) return;
        d.shared = true;
        return this.host.send(peer, { t: "doc", path: m.path, id: d.id, state: encode(Y.encodeStateAsUpdate(d.doc)), known: [...d.known], versions: d.versions });
      }
      case "doc":
        if (mayEdit && shareable(m.path)) this.join(peer, m).catch(() => {}); // a file that can't be read stays as it is
        return;
      case "edit": {
        if (!mayEdit) return;
        const d = this.docs.get(m.path);
        if (!d || d.id !== m.id) {
          // They have another document for it: settle which one to use.
          if (d) this.tell(peer, m.path, d);
          else this.want(peer, m.path);
          return;
        }
        p.docs.set(m.path, m.id);
        d.shared = true;
        this.typed.add(login);
        Y.applyUpdate(d.doc, decode(m.update), new From(peer));
        for (const blob of m.known ?? []) d.known.add(blob);
        return this.learn(d);
      }
      case "known": {
        const d = this.docs.get(m.path);
        if (!mayEdit || d?.id !== m.id) return;
        if (m.state) remember(d, { blob: m.blob, state: m.state });
        d.soon.push({ blob: m.blob, sv: decode(m.sv) });
        return this.learn(d);
      }
      case "sync":
        return this.host.askSync();
      case "rename": {
        if (!mayEdit || !this.under(m.from).length || !this.under(m.from).every((f) => shareable(m.to + f.slice(m.from.length)))) return;
        for (const path of this.under(m.from)) this.move(path, m.to + path.slice(m.from.length));
        return this.host.renamed(m.from, m.to);
      }
      case "remove":
        if (!mayEdit || !this.docs.has(m.path)) return; // folders and other files go with the next sync
        this.forget(m.path);
        return this.host.removed(m.path);
      case "cursor": {
        const old = p.cursor?.path;
        p.cursor = m.path && m.id ? { path: m.path, id: m.id, anchor: Y.createRelativePositionFromJSON(m.anchor), head: Y.createRelativePositionFromJSON(m.head) } : null;
        if (old && old !== m.path) this.host.cursorsMoved(old);
        if (m.path) this.host.cursorsMoved(m.path);
        return;
      }
      case "comments":
        return this.host.commentsChanged();
    }
  }

  private offered(peer: string, p: Peer, o: Offer, mayEdit: boolean) {
    if (!shareable(o.path)) return;
    p.docs.set(o.path, o.id);
    const d = this.docs.get(o.path);
    if (d?.id === o.id) {
      d.shared = true;
      const theirs = decode(o.sv);
      const ours = Y.encodeStateVector(d.doc);
      const differ = o.gone !== deletions(d.doc);
      if (differ || !includes(theirs, ours)) this.host.send(peer, { t: "edit", path: o.path, id: d.id, update: encode(Y.encodeStateAsUpdate(d.doc, theirs)), known: [...d.known] });
      // If they have more than we do, the versions it includes come with it.
      if (mayEdit && !differ && includes(ours, theirs)) for (const blob of o.known) d.known.add(blob);
      return;
    }
    if (mayEdit && (!d || this.yields(d, o))) this.want(peer, o.path);
    else if (d && this.host.canEdit()) this.tell(peer, o.path, d);
  }

  private told = new Map<string, number>();
  /** Our document for a file, to someone who has another. Not over and over, should we disagree. */
  private tell(peer: string, path: string, d: Shared) {
    const key = `${peer} ${path}`;
    if (Date.now() - (this.told.get(key) ?? 0) < RETRY) return;
    this.told.set(key, Date.now());
    this.host.send(peer, { t: "have", docs: [this.offer(path, d)] });
  }

  /** Whether our document gives way to theirs. Both sides come to the same answer. */
  private yields(ours: Shared, theirs: Pick<Offer, "id" | "shared" | "known">): boolean {
    if (!this.host.canEdit()) return true;
    // One that has grown past the other's start is the one more people have edits in.
    const [oursCovers, theirsCovers] = [ours.known.has(theirs.id), theirs.known.includes(ours.id)];
    if (oursCovers !== theirsCovers) return theirsCovers;
    if (ours.shared !== theirs.shared) return theirs.shared;
    return theirs.id < ours.id;
  }

  private want(peer: string, path: string) {
    const asked = this.joining.get(path);
    if (asked && Date.now() - asked < RETRY) return;
    this.joining.set(path, Date.now());
    this.host.send(peer, { t: "want", path });
  }

  /** Take over a co-author's document for a file, with our own newer edits on top. */
  private async join(peer: string, m: Message & { t: "doc" }) {
    const { path } = m;
    const known = new Set(m.known);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, decode(m.state));
    const theirs = doc.getText("text").toString();
    let merged = theirs;
    let [here, there]: Change[][] = [[], []];
    for (;;) {
      const mine = await this.host.text(path);
      if (mine === null || mine === theirs || !this.host.canEdit()) break;
      const base = this.host.base(path);
      if (!base || !known.has(base)) {
        // Neither text is known to come from the other. A sync on both sides settles that.
        this.host.askSync();
        this.host.send(null, { t: "sync" }); // whoever keeps the file
        this.later(() => { if (this.peers.has(peer)) this.want(peer, path); }, RETRY + 100);
        return;
      }
      let from: string;
      try {
        from = await this.host.baseText(path);
      } catch {
        this.later(() => { if (this.peers.has(peer)) this.want(peer, path); }, 4 * RETRY);
        return;
      }
      if ((await this.host.text(path)) !== mine) continue; // typed meanwhile
      ({ text: merged, inMine: here, inTheirs: there } = rebased(from, mine, theirs));
      break;
    }
    this.joining.delete(path);
    const ours = this.docs.get(path);
    if (this.closed || !this.peers.has(peer) || (ours && (ours.id === m.id || !this.yields(ours, { id: m.id, shared: true, known: m.known })))) return;
    const d = this.install(path, m.id, doc, known, true);
    d.versions = m.versions;
    this.host.received(path, merged, here);
    // Edits typed since they sent it come with this, and ours go out.
    for (const id of this.peers.keys()) this.host.send(id, { t: "have", docs: [this.offer(path, d)] });
    doc.transact(() => {
      this.write(d, there, this.host.marksOf(path));
      this.host.marked(path);
    });
    this.host.cursorsMoved(path);
  }

  // ---------- Suggested changes ----------

  /**
   * The suggested changes of a shared file. An addition that others typed in is in
   * several parts, with the same id. `known` has the ids of all there have been here,
   * `settled` of those that were decided on.
   */
  marks(path: string): { marks: Mark[]; known: string[]; settled: string[] } | null {
    const d = this.docs.get(path);
    if (!d) return null;
    const settled: string[] = [];
    const known: string[] = [];
    const removed: Mark[] = [];
    for (const [id, m] of d.marks) {
      if (m === 0) settled.push(id);
      if (m && m.kind === "delete") {
        const place = d.places.get(id);
        const at = place && Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(place.at), d.doc)?.index;
        // The letters it belongs to can still be on their way from someone else.
        if (at === undefined) continue;
        removed.push({ ...m, id, from: at, to: at, n: place!.n });
      }
      known.push(id);
    }
    return { marks: [...this.sorted(d, removed), ...this.added(d)], known, settled };
  }

  /** The parts of the text that are suggested additions. */
  private added(d: Shared): Mark[] {
    const listed = new Map<number, { from: number; to: number; id: string }[]>();
    for (const [id, m] of d.marks) {
      for (const [writer, from, count] of (m && m.letters) || []) listed.set(writer, [...(listed.get(writer) ?? []), { from, to: from + count, id }]);
    }
    if (!listed.size && !d.writers.size) return [];
    const list: Mark[] = [];
    const add = ({ id, author, at }: Pick<Mark, "id" | "author" | "at">, from: number, to: number) => {
      const last = list[list.length - 1];
      if (d.marks.get(id) === 0) return;
      if (last?.id === id && last.to === from) last.to = to;
      else list.push({ id, author, at, kind: "insert", text: "", from, to, n: 0 });
    };
    this.eachItem(d, ({ client, clock }, from, to) => {
      const writer = d.writers.get(String(client));
      if (writer) return add(writer, from, to);
      const start = clock - from;
      const parts = (listed.get(client) ?? []).map((l) => ({ id: l.id, from: Math.max(from, l.from - start), to: Math.min(to, l.to - start) }));
      for (const p of parts.sort((a, b) => a.from - b.from)) {
        const m = d.marks.get(p.id);
        if (m && p.from < p.to) add({ ...m, id: p.id }, p.from, p.to);
      }
    });
    return list;
  }

  /** The letters in the text, as runs by one writer that are numbered through. */
  private eachItem(d: Shared, work: (id: { client: number; clock: number }, from: number, to: number) => void) {
    let at = 0;
    for (let item = d.text._start; item; item = item.right) {
      if (item.deleted || !item.countable) continue;
      work(item.id, at, at + item.length);
      at += item.length;
    }
  }

  /** The suggested changes were changed here. The text must be shared already. */
  mark(path: string, marks: Mark[], settled: Iterable<string>) {
    const d = this.docs.get(path);
    if (!d || !this.host.canEdit()) return;
    const now = this.marks(path)!.marks;
    const removed = new Map(now.map((m) => [m.id, m]));
    d.doc.transact(() => {
      for (const id of settled) if (d.marks.get(id)) d.marks.set(id, 0);
      for (const { id, author, at, kind, text, from, n } of marks) {
        const old = d.marks.get(id);
        const newer = !old ? old !== 0 : kind === "delete" && at > old.at;
        if (newer) d.marks.set(id, { author, at, kind, text });
        if (kind === "insert" || old === 0) continue;
        const place = removed.get(id);
        if (!newer && !place) continue; // its place is on the way
        // Before what is typed there.
        if (place?.from !== from || place.n !== n) d.places.set(id, { n, at: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(d.text, from, -1)) });
      }
      for (const m of marks) {
        const old = m.kind === "insert" && d.marks.get(m.id);
        if (!old) continue;
        const letters: [number, number, number][] = [];
        for (const gap of gaps(this.added(d), m.from, m.to)) {
          this.eachItem(d, ({ client, clock }, from, to) => {
            const [a, b] = [Math.max(from, gap.from), Math.min(to, gap.to)];
            if (a < b) letters.push([client, clock + a - from, b - a]);
          });
        }
        if (letters.length) d.marks.set(m.id, { ...old, letters: [...(old.letters ?? []), ...letters] });
      }
    });
  }

  /** Marks by their place. Where the text between two is deleted, that still tells which came first. */
  private sorted(d: Shared, marks: Mark[]): Mark[] {
    const counts = new Map<number, number>();
    for (const m of marks) if (m.kind === "delete") counts.set(m.from, (counts.get(m.from) ?? 0) + 1);
    const before = new Map<string, number>();
    if ([...counts.values()].some((c) => c > 1)) {
      const starts: { client: number; clock: number; length: number; at: number }[] = [];
      let at = 0;
      for (let item = d.text._start; item; item = item.right) {
        starts.push({ ...item.id, length: item.length, at });
        at += item.length;
      }
      for (const m of marks) {
        if (m.kind !== "delete" || counts.get(m.from) === 1) continue;
        const left = Y.createRelativePositionFromJSON(d.places.get(m.id)!.at).item;
        const run = left && starts.find((s) => s.client === left.client && s.clock <= left.clock && left.clock < s.clock + s.length);
        before.set(m.id, run ? run.at + left!.clock - run.clock + 1 : 0);
      }
    }
    const spot = (m: Mark) => before.get(m.id) ?? 0;
    return inTurn([...marks].sort((a, b) => a.from - b.from || spot(a) - spot(b) || a.n - b.n || (a.id < b.id ? -1 : 1)));
  }

  // ---------- Cursors ----------

  /** Tell the others where the cursor is, or that no shared file is in view. */
  pointAt(path: string | null, anchor = 0, head = 0) {
    if (!this.peers.size) return;
    const d = path ? this.docs.get(path) : undefined;
    if (!d) return this.host.send(null, { t: "cursor", path });
    const at = (pos: number) => Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(d.text, Math.min(pos, d.text.length)));
    this.host.send(null, { t: "cursor", path, id: d.id, anchor: at(anchor), head: at(head) });
  }

  cursors(path: string): Cursor[] {
    const d = this.docs.get(path);
    if (!d) return [];
    return [...this.peers].flatMap(([peer, { cursor }]) => {
      if (cursor?.path !== path || cursor.id !== d.id) return [];
      const at = (pos: Y.RelativePosition) => Y.createAbsolutePositionFromRelativePosition(pos, d.doc)?.index;
      const [anchor, head] = [at(cursor.anchor), at(cursor.head)];
      return anchor === undefined || head === undefined ? [] : [{ peer, anchor, head }];
    });
  }

  /** What a file's shared text is, for checks. */
  textOf(path: string): string | undefined {
    return this.docs.get(path)?.text.toString();
  }
  tellComments() {
    if (this.peers.size) this.host.send(null, { t: "comments" });
  }
}
