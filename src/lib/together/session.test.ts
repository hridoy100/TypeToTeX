import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Role } from "../api";
import { applyTo, changesBetween, rebase } from "./text";
import { Session, shareable, type Host, type LiveState, type Message, type Outside, type SharedFile } from "./session";

/** Several apps, and messages between them that take a while to arrive but stay in order. */
class World {
  apps = new Map<string, App>();
  lines = new Map<string, { from: string; to: string; m: Message }[]>();
  /** GitHub: blob id -> text, and the current version of each file. */
  blobs = new Map<string, string>();
  github = new Map<string, string>();
  states: Record<string, LiveState[]> = {};
  history: string[] = [];

  person(id: string, files: Record<string, string>, role: Role = "edit") {
    const app = new App(this, id, role);
    for (const [path, text] of Object.entries(files)) app.files.set(path, text);
    this.apps.set(id, app);
    return app;
  }
  commit(path: string, text: string) {
    const id = `${path}:${text}`;
    this.blobs.set(id, text);
    this.github.set(path, id);
    this.history.push(id);
    return id;
  }
  connect(...ids: string[]) {
    for (const a of ids) for (const b of ids) if (a !== b) { this.lines.set(`${a}>${b}`, []); }
    for (const a of ids) for (const b of ids) if (a !== b) this.apps.get(a)!.session.up(b);
  }
  disconnect(a: string, b: string) {
    for (const [x, y] of [[a, b], [b, a]]) { this.lines.delete(`${x}>${y}`); this.apps.get(x)!.session.down(y); }
  }
  /** Deliver one message from a line that has any. */
  step(pick = 0): boolean {
    const busy = [...this.lines.values()].filter((l) => l.length);
    if (!busy.length) return false;
    const { from, to, m } = busy[pick % busy.length].shift()!;
    this.apps.get(to)!.session.receive(from, JSON.parse(JSON.stringify(m)), from);
    return true;
  }
  async settle() {
    for (let quiet = 0, n = 0; quiet < 5; ) {
      if (n++ > 5000) throw new Error("they never stop talking: " + JSON.stringify([...this.lines.values()].flat().slice(0, 3)).slice(0, 1500));
      if (this.step()) quiet = 0;
      else quiet++;
      await vi.advanceTimersByTimeAsync(this.lines.size && quiet ? 3000 : 0);
    }
  }
}

class App implements Host {
  files = new Map<string, string>();
  bases = new Map<string, string>();
  session = new Session(this);
  syncs = 0;
  constructor(private world: World, readonly me: string, private myRole: Role) {}
  canEdit = () => this.myRole === "edit";
  role = (peer: string) => this.world.apps.get(peer)!.myRole;
  text = async (path: string) => this.files.get(path) ?? null;
  base = (path: string) => this.bases.get(path);
  baseText = async (path: string) => this.world.blobs.get(this.bases.get(path)!)!;
  history = async (path: string, blob: string) => this.world.states[path]?.find((s) => s.blob === blob) ?? null;
  received(path: string, text: string, changes: { from: number; to: number; insert: string }[]) {
    if (changes.length) expect(applyTo(this.files.get(path)!, changes)).toBe(text);
    this.files.set(path, text);
  }
  renamed(from: string, to: string) { this.files.set(to, this.files.get(from)!); this.files.delete(from); }
  removed(path: string) { this.files.delete(path); }
  /** A stand-in for sync.rs: pushes, or takes over GitHub's version. */
  askSync() { this.sync(); }
  sync() {
    this.syncs++;
    const merge: string[] = [];
    for (let round = 0; round < 3; round++) {
      this.session.absorb(this.world.states);
      const { files } = this.session.forSync(undefined, merge);
      const pulled: string[] = [];
      const unsettled = this.run(files, pulled);
      if (!unsettled.length) return this.session.synced(pulled, false, files);
      merge.push(...this.session.takeIn(unsettled));
    }
    throw new Error("a merge can't be left unsettled");
  }
  private run(files: Record<string, SharedFile>, pulled: string[]): Outside[] {
    const unsettled: Outside[] = [];
    for (const [path, id] of this.world.github) {
      if (files[path]?.known.includes(id)) this.bases.set(path, id);
      if (files[path]?.wait) continue;
      if (this.bases.get(path) !== id && files[path]?.live && !files[path].merge) {
        const { history, blobs } = this.world;
        let i = history.length - 1;
        while (i > 0 && !files[path].known.includes(history[i - 1])) i--;
        for (; i < history.length; i++) unsettled.push({ path, blob: history[i], base: history[i - 1], text: blobs.get(history[i])! });
        continue;
      }
      const mine = this.files.get(path);
      const base = this.world.blobs.get(this.bases.get(path) ?? "");
      if (this.bases.get(path) !== id) {
        this.files.set(path, mine === undefined || base === undefined ? this.world.blobs.get(id)! : rebase(base, mine, this.world.blobs.get(id)!));
        this.bases.set(path, id);
        pulled.push(path);
        this.session.edited(path, this.files.get(path)!);
      }
      if (this.canEdit() && this.files.get(path) !== this.world.blobs.get(id)) {
        const blob = this.world.commit(path, this.files.get(path)!);
        this.bases.set(path, blob);
        const live = files[path]?.live;
        if (live && live.text === this.files.get(path)) (this.world.states[path] ??= []).unshift({ id: live.id, blob, state: live.state });
      }
    }
    return unsettled;
  }
  send(to: string | null, m: Message) {
    for (const [key, line] of this.world.lines) if (key.startsWith(this.me + ">") && (!to || key === `${this.me}>${to}`)) line.push({ from: this.me, to: key.split(">")[1], m });
  }
  cursorsMoved() {}
  commentsChanged() {}
  type(path: string, at: number, insert: string, remove = 0) {
    const old = this.files.get(path)!;
    const changes = [{ from: at, to: Math.min(old.length, at + remove), insert }];
    this.files.set(path, applyTo(old, changes));
    this.session.edited(path, this.files.get(path)!, changes);
  }
}

const TEXT = "Light bends in glass.\nWe measured it.\n";
/** People who all start from the same version on GitHub. */
function team(...ids: string[]) {
  const world = new World();
  const id = world.commit("main.tex", TEXT);
  const people = ids.map((i) => {
    const p = world.person(i, { "main.tex": TEXT });
    p.bases.set("main.tex", id);
    return p;
  });
  return { world, people };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("text", () => {
  test("changes never cut an emoji in half", () => {
    const [a, b] = ["x😀y", "x😁y"];
    expect(changesBetween(a, b)).toEqual([{ from: 1, to: 3, insert: "😁" }]);
    expect(applyTo(a, changesBetween(a, b))).toBe(b);
  });
  test("one person's edits go on top of another's", () => {
    expect(rebase("a cat sat", "a black cat sat", "a cat sat down")).toBe("a black cat sat down");
    expect(rebase("a", "a b", "a b")).toBe("a b");
    // Theirs already has my edit, and more after it.
    expect(rebase("one\n", "one\ntwo\n", "one\ntwo\nthree\n")).toBe("one\ntwo\nthree\n");
  });
  test("only plain project files are shared", () => {
    for (const ok of ["main.tex", "ch/intro.tex", "refs.bib"]) expect(shareable(ok)).toBe(true);
    for (const bad of ["../x.tex", "/x.tex", ".typetotex/a.tex", ".latexmkrc", "a/../../b.tex", "C:\\x.tex", "run.sh", "a//b.tex"]) expect(shareable(bad)).toBe(false);
  });
});

test("typing shows up for the others, and at the same spot combines", async () => {
  const { world, people: [ann, bob] } = team("a", "b");
  world.connect("a", "b");
  await ann.session.share("main.tex");
  await world.settle();
  ann.type("main.tex", 5, " always");
  bob.type("main.tex", 5, " often");
  await world.settle();
  expect(ann.files.get("main.tex")).toBe(bob.files.get("main.tex"));
  expect(ann.files.get("main.tex")).toMatch(/^Light( always often| often always) bends/);
});

test("both opening the file at once settles on one document", async () => {
  const { world, people: [ann, bob] } = team("a", "b");
  ann.files.set("main.tex", "Ann. " + TEXT);
  bob.files.set("main.tex", TEXT + "Bob.\n");
  world.connect("a", "b");
  await Promise.all([ann.session.share("main.tex"), bob.session.share("main.tex")]);
  await world.settle();
  for (const p of [ann, bob]) expect(p.files.get("main.tex")).toBe("Ann. " + TEXT + "Bob.\n");
});

test("a co-author with an older or newer version from GitHub syncs first", async () => {
  const { world, people: [ann, bob] } = team("a", "b");
  // Bob was here before and pushed; ann hasn't synced since, and has an edit.
  bob.files.set("main.tex", TEXT + "Newer.\n");
  bob.bases.set("main.tex", world.commit("main.tex", TEXT + "Newer.\n"));
  ann.type("main.tex", 0, "Ann. ");
  world.connect("a", "b");
  await Promise.all([ann.session.share("main.tex"), bob.session.share("main.tex")]);
  await world.settle();
  for (const p of [ann, bob]) expect(p.files.get("main.tex")).toBe("Ann. " + TEXT + "Newer.\n");
});

test("one person syncs for all, and the others don't take their own edits in twice", async () => {
  const { world, people: [ann, bob] } = team("a", "b");
  world.connect("a", "b");
  await bob.session.share("main.tex");
  await world.settle();
  bob.type("main.tex", 0, "Bob. ");
  await world.settle();
  expect(bob.session.forSync().files["main.tex"].wait).toBe(true);
  expect(ann.session.forSync()).toMatchObject({ files: { "main.tex": { wait: false } }, authors: ["b"] });
  ann.sync();
  expect(world.blobs.get(world.github.get("main.tex")!)).toBe("Bob. " + TEXT);
  bob.type("main.tex", 0, "Again. ");
  await world.settle();
  bob.sync();
  expect(bob.files.get("main.tex")).toBe("Again. Bob. " + TEXT);
  // Someone who isn't connected pushes: ann takes it in, for both.
  world.commit("main.tex", "Bob. " + TEXT + "Cy.\n");
  bob.sync();
  ann.sync();
  await world.settle();
  bob.sync();
  for (const p of [ann, bob]) expect(p.files.get("main.tex")).toBe("Again. Bob. " + TEXT + "Cy.\n");
  // Ann leaves; bob carries on and syncs himself.
  world.disconnect("a", "b");
  bob.type("main.tex", 0, "Alone. ");
  bob.sync();
  expect(world.blobs.get(world.github.get("main.tex")!)).toBe("Alone. Again. Bob. " + TEXT + "Cy.\n");
});

test("edits made while the connection was down are exchanged once it's back", async () => {
  const { world, people: [ann, bob] } = team("a", "b");
  world.connect("a", "b");
  await ann.session.share("main.tex");
  await world.settle();
  world.disconnect("a", "b");
  ann.type("main.tex", 0, "Ann. ");
  bob.type("main.tex", 0, "Bob. ");
  world.connect("a", "b");
  await world.settle();
  expect(ann.files.get("main.tex")).toBe(bob.files.get("main.tex"));
  expect(ann.files.get("main.tex")).toMatch(/^(Ann\. Bob\. |Bob\. Ann\. )Light/);
});

test("restarting the app in the middle doesn't double anything", async () => {
  const { world, people: [ann, bob] } = team("a", "b");
  world.connect("a", "b");
  await ann.session.share("main.tex");
  await world.settle();
  bob.type("main.tex", 0, "Bob. ");
  ann.type("main.tex", 21, " Ann.");
  await world.settle();
  const both = ann.files.get("main.tex")!;
  world.disconnect("a", "b");
  const kept = bob.session.keep();
  // Closed in the usual way, then after a crash that lost the latest edits' history.
  for (const lost of [false, true]) {
    bob.session.close();
    bob.session = new Session(bob);
    if (lost) kept[0].state = kept[0].versions[0].state;
    await bob.session.restore(kept);
    world.connect("a", "b");
    await bob.session.share("main.tex");
    await world.settle();
    for (const p of [ann, bob]) expect(p.files.get("main.tex")).toBe(both);
    world.disconnect("a", "b");
  }
});

test("people who can only view get the edits and can't make any", async () => {
  const { world, people: [ann] } = team("a");
  const vic = world.person("0", { "main.tex": "stale" }, "view");
  world.connect("a", "0");
  await ann.session.share("main.tex");
  await world.settle();
  ann.type("main.tex", 0, "Ann. ");
  await world.settle();
  expect(vic.files.get("main.tex")).toBe("Ann. " + TEXT);
  expect(ann.session.keeper).toBe("a");
  // Even an altered app gets nowhere.
  vic.session.edited("main.tex", "gone");
  vic.send(null, { t: "remove", path: "main.tex" });
  await world.settle();
  expect(ann.files.get("main.tex")).toBe("Ann. " + TEXT);
});

test("new, renamed and deleted files", async () => {
  const { world, people: [ann, bob] } = team("a", "b");
  world.connect("a", "b");
  ann.files.set("ch/new.tex", "Hello");
  await ann.session.share("ch/new.tex");
  await world.settle();
  expect(bob.files.get("ch/new.tex")).toBe("Hello");
  ann.files.set("ch/two.tex", ann.files.get("ch/new.tex")!);
  ann.files.delete("ch/new.tex");
  ann.session.renamed("ch/new.tex", "ch/two.tex");
  await world.settle();
  bob.type("ch/two.tex", 5, "!");
  await world.settle();
  expect(ann.files.get("ch/two.tex")).toBe("Hello!");
  bob.files.delete("ch/two.tex");
  bob.session.removed("ch/two.tex");
  await world.settle();
  expect(ann.files.has("ch/two.tex")).toBe(false);
});

test("cursors stay with their text", async () => {
  const { world, people: [ann, bob] } = team("a", "b");
  world.connect("a", "b");
  await ann.session.share("main.tex");
  await world.settle();
  bob.session.pointAt("main.tex", 6, 11);
  await world.settle();
  expect(ann.session.cursors("main.tex")).toEqual([{ peer: "b", anchor: 6, head: 11 }]);
  ann.type("main.tex", 0, "So: ");
  expect(ann.session.cursors("main.tex")).toEqual([{ peer: "b", anchor: 10, head: 15 }]);
});

test("three people typing, leaving, coming back and syncing always end up with the same text", async () => {
  let seed = 5;
  const next = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) >> 8) % n;
  for (let round = 0; round < 40; round++) {
    const { world, people } = team("a", "b", "c");
    const ids = ["a", "b", "c"];
    world.connect(...ids);
    let away: string | null = null;
    const words = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const who = people[next(3)];
      const kind = next(12);
      if (kind < 6) {
        const word = `<${who.me}${i}>`;
        const text = who.files.get("main.tex")!;
        // Between words, so that every one of them can be looked for afterwards.
        const spots = [0, text.length, ...[...text.matchAll(/>/g)].map((m) => m.index + 1)];
        words.add(word);
        who.type("main.tex", spots[next(spots.length)], word);
      } else if (kind < 10) for (let n = next(6); n >= 0; n--) world.step(next(6));
      else if (kind === 10) who.sync();
      else if (away) {
        const back: string = away;
        away = null;
        for (const o of ids) if (o !== back) { world.lines.set(`${o}>${back}`, []); world.lines.set(`${back}>${o}`, []); }
        for (const o of ids) if (o !== back) { world.apps.get(o)!.session.up(back); world.apps.get(back)!.session.up(o); }
      } else {
        away = who.me;
        for (const o of ids) if (o !== away) world.disconnect(away, o);
      }
      await vi.advanceTimersByTimeAsync(next(3) ? 0 : 900);
    }
    if (away) for (const o of ids) if (o !== away) {
      world.lines.set(`${o}>${away}`, []); world.lines.set(`${away}>${o}`, []);
      world.apps.get(o)!.session.up(away); world.apps.get(away)!.session.up(o);
    }
    await world.settle();
    for (const p of people) p.sync();
    await world.settle();
    for (const p of people) p.sync();
    const texts = people.map((p) => p.files.get("main.tex")!);
    expect(texts[1], `round ${round}`).toBe(texts[0]);
    expect(texts[2], `round ${round}`).toBe(texts[0]);
    for (const w of words) expect(texts[0].split(w).length - 1, `${w} in round ${round}: ${texts[0]}`).toBe(1);
  }
});
