// Working with other people: background sync, who is here, and review comments.
import { api, type Anchor, type Peer, type Thread } from "./api";
import { locate } from "./anchors";
import { app } from "./store.svelte";

const SECOND = 1000;
/** How often to sync: more often while someone else is here. */
const WITH_OTHERS = 30 * SECOND;
const ALONE = 60 * SECOND;
const IN_BACKGROUND = 120 * SECOND;
const LONGEST_WAIT = 600 * SECOND;
/** Someone who hasn't checked in for this long has left. */
const GONE_AFTER = 240 * SECOND;
const CHECK_IN_EVERY = 90 * SECOND;

/** People who checked in recently, without the user themselves. */
export function present(peers: Peer[], now: string | null, me: string | null): Peer[] {
  const time = now ? Date.parse(now) : Date.now();
  return peers.filter((p) => p.login.toLowerCase() !== me?.toLowerCase() && time - Date.parse(p.at) < GONE_AFTER);
}

/** The wait before the next sync, doubling after each failure in a row. */
export function nextWait(others: number, hidden: boolean, failures: number): number {
  const usual = hidden ? IN_BACKGROUND : others ? WITH_OTHERS : ALONE;
  return Math.min(LONGEST_WAIT, usual * 2 ** failures);
}

class CollabStore {
  peers = $state<Peer[]>([]);
  threads = $state.raw<Thread[]>([]);
  /** Why comments couldn't be loaded, or null. */
  commentsError = $state<string | null>(null);
  /** A comment being written: the text it is about. */
  draft = $state<Anchor | null>(null);
  /** The thread picked in the editor or the panel. */
  focused = $state<number | null>(null);
  /** Bumped to ask for the Review panel. */
  showPanel = $state(0);

  private timer: ReturnType<typeof setTimeout> | undefined;
  private dueAt = Infinity;
  private failures = 0;
  private running = false;
  private runAgain = false;
  /** Goes up when the project, account or link changes, so late answers are dropped. */
  private session = 0;
  private announced = { file: undefined as string | null | undefined, at: 0 };

  /** Whether this project is linked and someone is signed in. */
  get connected() {
    return !!app.project && !!app.github.link && !!app.github.login;
  }
  get canComment() {
    return this.connected && app.role !== "view";
  }
  get openThreads() {
    return this.threads.filter((t) => !t.resolved);
  }

  /** Start over for the project that is open now. */
  async start() {
    const session = ++this.session;
    clearTimeout(this.timer);
    this.dueAt = Infinity;
    this.failures = 0;
    this.runAgain = false;
    this.peers = [];
    this.threads = [];
    this.commentsError = null;
    this.draft = null;
    this.focused = null;
    this.announced = { file: undefined, at: 0 };
    if (!this.connected) return;
    const saved = await api.savedComments().catch(() => []);
    if (session !== this.session) return;
    this.threads = saved;
    if (app.github.link?.auto) this.schedule(0);
    else this.refreshComments(true);
  }

  /** Say goodbye to co-authors before the project closes. */
  leave() {
    if (this.announced.at) api.leave().catch(() => {});
    this.announced = { file: undefined, at: 0 };
  }

  /** Something was saved: sync shortly, unless GitHub is unreachable and we're waiting it out. */
  soon() {
    if (this.connected && app.github.link?.auto && !this.failures) this.schedule(2 * SECOND);
  }

  /** The window or the connection is back. */
  catchUp() {
    if (!this.connected || !app.github.link?.auto) return;
    this.failures = 0;
    this.schedule(SECOND);
  }

  private schedule(ms: number) {
    if (this.running) {
      this.runAgain = true;
      return;
    }
    const at = Date.now() + ms;
    if (at >= this.dueAt) return;
    clearTimeout(this.timer);
    this.dueAt = at;
    this.timer = setTimeout(() => this.round(true), ms);
  }

  /** The Sync button. */
  syncNow() {
    return this.round(false);
  }

  /** One round: files, then comments, then who is here. */
  private async round(quiet: boolean) {
    if (this.running || !this.connected) return;
    const session = this.session;
    clearTimeout(this.timer);
    this.dueAt = Infinity;
    this.running = true;
    this.runAgain = false;
    try {
      await app.syncGitHub(quiet);
      if (session !== this.session) return;
      this.failures = app.syncError ? this.failures + 1 : 0;
      if (!app.syncError) {
        await this.refreshComments();
        if (app.github.link?.auto) await this.refreshPeers();
      }
    } finally {
      this.running = false;
      if (this.connected && app.github.link?.auto) {
        const again = session !== this.session || (this.runAgain && !this.failures);
        this.schedule(again ? 2 * SECOND : nextWait(this.peers.length, document.hidden, this.failures));
      }
    }
  }

  private everRefreshed = 0;
  async refreshComments(full = this.everRefreshed !== this.session) {
    const session = this.session;
    try {
      const threads = await api.comments(full);
      if (session !== this.session) return;
      this.everRefreshed = session;
      this.threads = threads;
      this.commentsError = null;
    } catch (e) {
      if (session === this.session) this.commentsError = String(e);
    }
  }

  private async refreshPeers() {
    const session = this.session;
    const file = app.active;
    // Without permission to write to the repository nobody can check in; that's fine.
    if (file !== this.announced.file || Date.now() - this.announced.at > CHECK_IN_EVERY) {
      const ok = await api.announce(file).then(() => true, () => false);
      if (session !== this.session) return;
      this.announced = { file, at: ok ? Date.now() : 0 };
    }
    const found = await api.peers().catch(() => null);
    if (found && session === this.session) this.peers = present(found.peers, found.now, app.github.login);
  }

  // ---------- Comments ----------

  begin(anchor: Anchor) {
    if (!anchor.quote) return app.notify("Select the text to comment on first");
    this.draft = anchor;
    this.focused = null;
    this.showPanel++;
  }

  focus(number: number) {
    this.focused = number;
    this.showPanel++;
  }

  /** Run a change to the comments; false (with a notice) if it failed. */
  private async change(work: () => Promise<Thread[]>): Promise<boolean> {
    const session = this.session;
    try {
      const threads = await work();
      if (session === this.session) this.threads = threads;
      return true;
    } catch (e) {
      app.notify(String(e), "error");
      return false;
    }
  }

  async post(body: string): Promise<boolean> {
    const anchor = this.draft;
    if (!anchor) return false;
    const ok = await this.change(() => api.comment($state.snapshot(anchor), body));
    if (ok && this.draft === anchor) this.draft = null;
    return ok;
  }
  reply(number: number, body: string) {
    return this.change(() => api.reply(number, body));
  }
  resolve(number: number, resolved: boolean) {
    return this.change(() => api.setResolved(number, resolved));
  }

  /** Open the file a thread is about, at its text. */
  async goTo(t: Thread) {
    this.focused = t.number;
    if (!app.filePaths().includes(t.anchor.path)) return app.notify(`${t.anchor.path} is no longer in the project`);
    await app.openFile(t.anchor.path);
    const text = app.buffers[t.anchor.path]?.text.replace(/\r\n/g, "\n") ?? "";
    const at = locate(text, t.anchor);
    await app.revealLine(t.anchor.path, at ? text.slice(0, at.from).split("\n").length : t.anchor.line);
  }
}

export const collab = new CollabStore();
app.onEdited = () => collab.soon();

/** "5 min ago", or the date for older things. */
export function ago(iso: string, now = Date.now()): string {
  const mins = Math.floor((now - Date.parse(iso)) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.floor(mins / 60)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
