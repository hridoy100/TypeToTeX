// Finding the text a review comment is about, even after the document around it changed.
import type { Anchor } from "./api";

/** Longest stretch of text one comment can point at. */
export const MAX_QUOTE = 1000;
const CONTEXT = 40;

export interface Range { from: number; to: number }

/** Describe a selection so `locate` can find it again later. */
export function makeAnchor(path: string, text: string, from: number, to: number): Anchor {
  // Leave out line breaks and spaces picked up at the ends of the selection.
  while (from < to && /\s/.test(text[from])) from++;
  while (to > from && /\s/.test(text[to - 1])) to--;
  to = Math.min(to, from + MAX_QUOTE);
  return {
    path,
    line: lineAt(text, from),
    quote: text.slice(from, to),
    before: text.slice(Math.max(0, from - CONTEXT), from),
    after: text.slice(to, to + CONTEXT),
  };
}

export function lineAt(text: string, pos: number): number {
  let line = 1;
  for (let i = text.indexOf("\n"); i >= 0 && i < pos; i = text.indexOf("\n", i + 1)) line++;
  return line;
}

function common(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}
const reversed = (s: string) => [...s].reverse().join("");

/** Where the anchor's text is now, or null if it is gone. */
export function locate(text: string, a: Anchor): Range | null {
  if (!a.quote) return null;
  let best: (Range & { score: number }) | null = null;
  // The same words can appear many times: prefer the matching surroundings, then the nearest line.
  for (let i = text.indexOf(a.quote), tries = 0; i >= 0 && tries < 500; i = text.indexOf(a.quote, i + 1), tries++) {
    const to = i + a.quote.length;
    const context =
      common(reversed(a.before), reversed(text.slice(Math.max(0, i - CONTEXT), i))) + common(a.after, text.slice(to, to + CONTEXT));
    const score = context - Math.min(1, Math.abs(lineAt(text, i) - a.line) / 10000);
    if (!best || score > best.score) best = { from: i, to, score };
  }
  if (best) return { from: best.from, to: best.to };
  // The words themselves were edited: take what now sits between the same surroundings.
  if (a.before.trim().length < 8 || a.after.trim().length < 8) return null;
  const start = text.indexOf(a.before);
  if (start < 0) return null;
  const from = start + a.before.length;
  const to = text.indexOf(a.after, from);
  return to > from && to - from <= a.quote.length * 3 + 100 ? { from, to } : null;
}
