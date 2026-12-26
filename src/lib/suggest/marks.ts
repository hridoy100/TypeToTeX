// Suggested changes in a text: what was added and removed, by whom, until someone
// accepts or rejects it. Added text is in the document already; removed text is
// not, and is kept here.
//
// These functions keep the marks right while the text is edited, and carry out a
// decision. Positions count characters in the text with \n line breaks.
import { ChangeSet } from "@codemirror/state";
import { lineAt, locate } from "../anchors";
import { applyTo, type Change } from "../together/text";

export interface Mark {
  /** An addition that others typed in is in several parts, with the same id. */
  id: string;
  author: string;
  /** When it was made or last changed, in milliseconds. Of two versions of a removal the later one counts. */
  at: number;
  kind: "insert" | "delete";
  /** The added text, or for removed text the place it was (from = to). */
  from: number;
  to: number;
  /** The removed text. */
  text: string;
  /** Order among removals in the same place. */
  n: number;
}
export interface Marked { text: string; marks: Mark[] }
export interface Author { login: string; now: number; id: () => string }

/** Removed text comes before what was added in the same place, as when replacing a word. */
export const inOrder = (marks: Mark[]) =>
  [...marks].sort((a, b) => a.from - b.from || Number(a.kind === "insert") - Number(b.kind === "insert") || a.n - b.n || (a.id < b.id ? -1 : 1));

const alive = (m: Mark) => (m.kind === "insert" ? m.to > m.from : m.text !== "");

/** Removals that come to be in the same place, once the text between them is gone, keep their order. */
export function inTurn(marks: Mark[]): Mark[] {
  let last: Mark | null = null;
  return marks.map((m) => {
    if (m.kind !== "delete") return m;
    last = last && last.from === m.from && last.n >= m.n ? { ...m, n: last.n + 1 } : m;
    return last;
  });
}

/** Marks after an edit that is not itself a suggestion. */
export function follow(marks: Mark[], changes: Change[], length: number): Mark[] {
  if (!marks.length || !changes.length) return marks;
  const set = ChangeSet.of(changes, length);
  return inTurn(inOrder(marks).map((m) => {
    if (m.kind === "delete") {
      const from = set.mapPos(m.from, -1);
      return from === m.from ? m : { ...m, from, to: from };
    }
    const [from, to] = [set.mapPos(m.from, 1), set.mapPos(m.to, -1)];
    return from === m.from && to === m.to ? m : { ...m, from, to: Math.max(from, to) };
  })).filter(alive);
}

/**
 * Marks after an edit by someone who is suggesting changes. `changes` count
 * positions in `before`. With `undo`, text that comes back takes its removal back.
 */
export function track(marks: Mark[], before: string, changes: Change[], me: Author, undo = false): Mark[] {
  // From the last to the first, so positions before each are still those in `before`.
  for (const c of [...changes].reverse()) {
    if (c.to > c.from) marks = remove(marks, before, c.from, c.to, me);
    if (c.insert) marks = (undo && putBack(marks, c.from, c.insert, me)) || add(marks, c.from, c.insert.length, me);
  }
  return marks;
}

function remove(marks: Mark[], text: string, from: number, to: number, me: Author): Mark[] {
  const inserts = marks.filter((m) => m.kind === "insert" && m.from < to && m.to > from);
  const removals = inOrder(marks.filter((m) => m.kind === "delete" && m.from >= from && m.from <= to));
  // Our own removals on either side grow; someone else's there stay theirs.
  const others = (m: Mark) => m.author !== me.login;
  const start = removals.filter((m) => m.from === from);
  const end = removals.filter((m) => m.from === to);
  // Someone else's removal after ours comes between, so ours can't grow over it.
  const joinStart = start.length && !others(start[start.length - 1]) ? start.pop() : undefined;
  const joinEnd = end.length && !others(end[0]) ? end.shift() : undefined;
  const inner = removals.filter((m) => m.from > from && m.from < to);

  let gone = joinStart?.text ?? "";
  let pos = from;
  const plainUpTo = (end: number) => {
    // Added text that was never accepted simply goes.
    while (pos < end) {
      const inside = inserts.find((m) => m.from <= pos && m.to > pos);
      const next = Math.min(end, inside ? inside.to : Math.min(...inserts.filter((m) => m.from > pos).map((m) => m.from), end));
      if (!inside) gone += text.slice(pos, next);
      pos = next;
    }
  };
  for (const m of inner) {
    plainUpTo(m.from);
    gone += m.text;
  }
  plainUpTo(to);
  gone += joinEnd?.text ?? "";

  const used = new Set([joinStart, joinEnd, ...inner].map((m) => m?.id));
  const rest = follow(marks.filter((m) => !used.has(m.id)), [{ from, to, insert: "" }], text.length);
  if (!gone) return rest;
  const n = Math.max(-1, ...start.map((m) => m.n)) + 1;
  const after = new Map(end.map((m, i) => [m.id, n + 1 + i]));
  const old = joinStart ?? joinEnd;
  return [
    ...rest.map((m) => (after.has(m.id) ? { ...m, n: after.get(m.id)! } : m)),
    { id: old?.id ?? me.id(), author: me.login, at: Math.max(me.now, (joinStart?.at ?? 0) + 1, (joinEnd?.at ?? 0) + 1), kind: "delete", from, to: from, text: gone, n },
  ];
}

function add(marks: Mark[], at: number, length: number, me: Author): Mark[] {
  const touching = marks.filter((m) => m.kind === "insert" && m.author === me.login && m.from <= at && m.to >= at);
  const own = touching.find((m) => m.from < at) ?? touching[0];
  if (own) {
    // Removals at the end of our text come after what is typed there.
    const pushes = (m: Mark) => m.from > at || (m.from === at && m !== own && (m.kind === "insert" || own.to === at));
    return marks.map((m) => (m === own ? { ...m, to: m.to + length, at: me.now } : pushes(m) ? { ...m, from: m.from + length, to: m.to + length } : m));
  }
  return [...open(marks, at, length, Infinity), { id: me.id(), author: me.login, at: me.now, kind: "insert", from: at, to: at + length, text: "", n: 0 }];
}

/** Make room for text that belongs to no mark; `n` is its place among the removals there. */
function open(marks: Mark[], at: number, length: number, n: number): Mark[] {
  return marks.flatMap((m) => {
    if (m.from > at || (m.from === at && (m.kind === "insert" || m.n > n))) return [{ ...m, from: m.from + length, to: m.to + length }];
    if (m.kind === "insert" && m.to > at) return [{ ...m, to: at }, { ...m, from: at + length, to: m.to + length }];
    return [m];
  });
}

/** Undoing a removal: the part that is back in the text is no longer suggested to go. */
function putBack(marks: Mark[], at: number, back: string, me: Author): Mark[] | null {
  const m = marks.find((m) => m.kind === "delete" && m.author === me.login && m.from === at && (m.text.startsWith(back) || m.text.endsWith(back)));
  if (!m) return null;
  const rest = open(marks.filter((x) => x !== m), at, back.length, m.n);
  if (m.text === back) return rest;
  const first = m.text.startsWith(back);
  const from = first ? at + back.length : at;
  return [...rest, { ...m, at: Math.max(me.now, m.at + 1), from, to: from, text: first ? m.text.slice(back.length) : m.text.slice(0, -back.length) }];
}

/** Marks after an undo while not suggesting: a removal suggested earlier is taken back. */
export function undone(marks: Mark[], changes: Change[], length: number, me: Author): Mark[] {
  for (const c of [...changes].reverse()) marks = (c.to === c.from && putBack(marks, c.from, c.insert, me)) || follow(marks, [c], length);
  return marks;
}

/**
 * Put together what the shared document says with what is here: `live` are its
 * marks, `known` the ids it has had, `here` ours. Everyone comes to the same marks.
 */
export function combine(live: Mark[], known: Set<string>, here: Mark[]): Mark[] {
  const ours = new Map(here.map((m) => [m.id, m]));
  const all = live.map((m) => {
    const mine = ours.get(m.id);
    return m.kind === "delete" && mine && mine.at > m.at ? { ...m, at: mine.at, text: mine.text } : m;
  });
  for (const m of here) {
    if (known.has(m.id)) continue;
    if (m.kind === "delete") all.push(m);
    else for (const gap of gaps(all, m.from, m.to)) all.push({ ...m, ...gap });
  }
  return inOrder(all);
}

/** The parts between two places that no addition covers. */
export function gaps(marks: Mark[], from: number, to: number): { from: number; to: number }[] {
  const list = [];
  for (const m of marks.filter((m) => m.kind === "insert").sort((a, b) => a.from - b.from)) {
    if (m.to <= from || m.from >= to) continue;
    if (m.from > from) list.push({ from, to: m.from });
    from = m.to;
  }
  if (from < to) list.push({ from, to });
  return list;
}

/** Accept or reject a suggestion. Also says what that does to the text. */
export function decide({ text, marks }: Marked, id: string, accept: boolean): Marked & { changes: Change[] } {
  const parts = inOrder(marks.filter((x) => x.id === id));
  const rest = marks.filter((x) => x.id !== id);
  if (accept || !parts.length) return { text, marks: rest, changes: [] };
  const changes = parts.map((m) => ({ from: m.from, to: m.to, insert: m.text }));
  const [first] = parts;
  return {
    text: applyTo(text, changes),
    marks: first.kind === "delete" ? open(rest, first.from, first.text.length, first.n) : follow(rest, changes, text.length),
    changes,
  };
}

/** Suggestions as people see them: a removal with what was put in its place is one change. */
export interface Suggestion { ids: string[]; author: string; at: number; from: number; to: number; removed: string; added: string }
export function suggestions({ text, marks }: Marked): Suggestion[] {
  const list: Suggestion[] = [];
  for (const m of inOrder(marks)) {
    const last = list[list.length - 1];
    if (m.kind === "insert" && last && !last.added && last.author === m.author && last.from === m.from) {
      Object.assign(last, { ids: [...last.ids, m.id], at: Math.max(last.at, m.at), to: m.to, added: text.slice(m.from, m.to) });
    } else list.push({ ids: [m.id], author: m.author, at: m.at, from: m.from, to: m.to, removed: m.text, added: text.slice(m.from, m.to) });
  }
  return list;
}

// ---------- Keeping them in a file ----------

/** A mark with the text around it, to find its place again after the document has changed. */
export interface Stored extends Mark { line: number; before: string; after: string; quote: string }
const AROUND = 32;
const QUOTE = 400;

export function store(text: string, m: Mark): Stored {
  return { ...m, line: lineAt(text, m.from), before: text.slice(Math.max(0, m.from - AROUND), m.from), after: text.slice(m.to, m.to + AROUND), quote: text.slice(m.from, Math.min(m.to, m.from + QUOTE)) };
}

/** Where a stored mark belongs now, or null if its place is gone. */
export function place(text: string, s: Stored): Mark | null {
  const { line, before, after, quote, ...m } = s;
  const at = (from: number, to: number) => ({ ...m, from, to });
  if (text.startsWith(quote, m.from) && text.slice(Math.max(0, m.from - before.length), m.from) === before && text.startsWith(after, m.to)) return at(m.from, m.to);
  if (m.kind === "insert") {
    // Short additions can be anywhere: without their surroundings it's a guess.
    if (before && after && !text.includes(before.slice(-8) + quote.slice(0, 1)) && !text.includes(quote.slice(-1) + after.slice(0, 8))) return null;
    const found = locate(text, { path: "", line, quote, before, after: m.to - m.from > quote.length ? "" : after });
    if (!found) return null;
    const end = found.from + (m.to - m.from);
    return m.to - m.from > quote.length && text.startsWith(after, end) ? at(found.from, end) : at(found.from, found.to);
  }
  const nearest = (what: string, offset: number) => {
    let best: number | null = null;
    for (let i = text.indexOf(what); i >= 0; i = text.indexOf(what, i + 1)) {
      if (best === null || Math.abs(i + offset - m.from) < Math.abs(best - m.from)) best = i + offset;
    }
    return best;
  };
  const spot = nearest(before + after, before.length) ?? (before.trim().length >= 6 ? nearest(before, before.length) : null) ?? (after.trim().length >= 6 ? nearest(after, 0) : null);
  return spot === null ? null : at(spot, spot);
}

export interface Book { files: Record<string, Stored[]>; settled: string[] }
/** Enough decisions that everyone has heard of the ones that are forgotten. */
const SETTLED_KEPT = 1000;

/** The same for everyone with the same suggestions, one to a line, so versions compare well. */
export function write({ files, settled }: Book): string {
  const list = Object.keys(files).sort().filter((p) => files[p].length).map((p) => {
    const marks = [...files[p]].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.from - b.from)).map((m) => "      " + JSON.stringify(m, Object.keys(m).sort()));
    return `    ${JSON.stringify(p)}: [\n${marks.join(",\n")}\n    ]`;
  });
  const old = [...new Set(settled)].sort().slice(-SETTLED_KEPT);
  return `{\n  "files": {${list.length ? `\n${list.join(",\n")}\n  ` : ""}},\n  "settled": ${JSON.stringify(old)}\n}\n`;
}

export function read(json: string): Book {
  const book = JSON.parse(json) as Partial<Book>;
  const valid = (s: Stored) => !!s && typeof s.id === "string" && typeof s.author === "string" && (s.kind === "insert" || s.kind === "delete") &&
    Number.isInteger(s.from) && Number.isInteger(s.to) && [s.text, s.before, s.after, s.quote].every((x) => typeof x === "string");
  const files = Object.entries(book.files ?? {}).map(([p, list]) => [p, Array.isArray(list) ? list.filter(valid) : []] as const);
  return { files: Object.fromEntries(files), settled: (book.settled ?? []).filter((x) => typeof x === "string") };
}
