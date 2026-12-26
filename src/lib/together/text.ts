// Edits to a text as lists of changes: finding them, and moving one person's past another's.
import { diff } from "@codemirror/merge";
import { ChangeSet, Text } from "@codemirror/state";

export interface Change { from: number; to: number; insert: string }

const isHigh = (c: number) => c >= 0xd800 && c < 0xdc00;
const isLow = (c: number) => c >= 0xdc00 && c < 0xe000;

/** What turns `a` into `b`. Never cuts a character (such as an emoji) in half. */
export function changesBetween(a: string, b: string): Change[] {
  if (a === b) return [];
  return diff(a, b, { scanLimit: 500 }).map(({ fromA, toA, fromB, toB }) => {
    if (fromA && isHigh(a.charCodeAt(fromA - 1))) { fromA--; fromB--; }
    if (isLow(a.charCodeAt(toA)) && isLow(b.charCodeAt(toB))) { toA++; toB++; }
    return { from: fromA, to: toA, insert: b.slice(fromB, toB) };
  });
}

/** `changes` are in order and count positions in the text before any of them. */
export function applyTo(text: string, changes: Change[]): string {
  let out = "";
  let at = 0;
  for (const c of changes) {
    out += text.slice(at, c.from) + c.insert;
    at = c.to;
  }
  return out + text.slice(at);
}

export const changeSet = (changes: Change[], length: number) => ChangeSet.of(changes, length);

export function listOf(set: ChangeSet): Change[] {
  const list: Change[] = [];
  set.iterChanges((from, to, _a, _b, insert) => list.push({ from, to, insert: insert.toString() }));
  return list;
}

/**
 * `theirs` with the edits that made `mine` from `base` on top, letter by letter.
 * Edits both have (such as ones that arrived here before) are not made twice.
 */
export function rebase(base: string, mine: string, theirs: string): string {
  if (mine === base || mine === theirs) return theirs;
  if (theirs === base) return mine;
  const other = changesBetween(base, theirs);
  const own = changesBetween(base, mine).filter((m) => !other.some((t) => t.from <= m.from && t.to >= m.to && t.insert.includes(m.insert)));
  if (!own.length) return theirs;
  const moved = changeSet(own, base.length).map(changeSet(other, base.length));
  return moved.apply(Text.of(theirs.split("\n"))).toString();
}
