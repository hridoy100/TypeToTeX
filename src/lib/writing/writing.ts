// Correcting text with a model without letting it touch the LaTeX: citations, references,
// math and comments are swapped for numbered marks before it sees the text, everything it
// returns is checked, and only the words it changed are changed in the source.

export type Mode = "grammar" | "clearer" | "shorter";

const COMMON = `The text is part of a LaTeX document. Keep LaTeX commands and their braces exactly as they are.
Reply with the text only: no explanations, quotes or notes. If nothing needs changing, reply with the same text.`;

export const SYSTEMS: Record<Mode, string> = {
  grammar: `You correct grammar, spelling and punctuation. Change only what is wrong: keep the writer's words, style, spelling variety (British or American) and meaning.\n${COMMON}`,
  clearer: `You edit scientific writing to read clearly and naturally. Keep every fact, number and claim, the writer's terms and the technical meaning. Add nothing new.\n${COMMON}`,
  shorter: `You shorten scientific writing by cutting needless words. Keep every fact, number and claim, and the writer's terms. Add nothing new.\n${COMMON}`,
};

/** Said only when there are marks: told about them for nothing, small models put them in. */
const MARKS = "\nMarks such as [[1]] stand for citations, references and formulas: keep every mark, unchanged and in its place in the sentence.";
export const systemFor = (mode: Mode, asked: Hidden) => SYSTEMS[mode] + (asked.marks.length ? MARKS : "");

/** A stretch of running text in the source. */
export interface Piece {
  from: number;
  to: number;
}

/** A change of a few words. */
export interface Edit {
  from: number;
  to: number;
  insert: string;
}

// What the model never sees: comments, math, and commands whose arguments aren't sentences.
const ARGS = String.raw`(?:\s*\[[^\]]*\])*(?:\s*\{(?:[^{}]|\{[^{}]*\})*\})`;
const HIDDEN = new RegExp(
  [
    String.raw`(?<!\\)%[^\n]*`,
    String.raw`\$\$[\s\S]*?\$\$`,
    String.raw`(?<!\\)\$(?:\\.|[^$\\])*\$`,
    String.raw`\\\([\s\S]*?\\\)`,
    String.raw`~?\\(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref|label|url|input|include|includegraphics|vspace|hspace|bibliography|bibliographystyle|SI|si|num|qty|unit|begin|end|usepackage|texttt|verb)\*?${ARGS}+`,
    String.raw`\\href\s*\{[^{}]*\}`,
  ].join("|"),
  "g",
);

const OPAQUE = /\\begin\s*\{(equation|align|gather|multline|eqnarray|displaymath|math|flalign|tabular|tabularx|tikzpicture|verbatim|Verbatim|lstlisting|minted|algorithm|algorithmic|thebibliography)(\*?)\}[\s\S]*?\\end\s*\{\1\2\}|\\\[[\s\S]*?\\\]/g;

/** Longest piece sent at once, in characters: small models lose their place in more. */
const LONGEST = 1100;

/** The paragraphs of a selection worth reading: running text, in pieces a small model can hold. */
export function pieces(source: string, from: number, to: number): Piece[] {
  const text = source.slice(from, to);
  // Blank out displays and code, so a paragraph ends there; every character keeps its place.
  const plain = text.replace(OPAQUE, (m) => m.replace(/[^\n]/g, " ").replace(/^ /, "\u0000").replace(/ $/, "\u0000"));
  const out: Piece[] = [];
  const add = (a: number, b: number) => {
    while (a < b && /\s/.test(plain[a])) a++;
    while (b > a && /\s/.test(plain[b - 1])) b--;
    const words = plain.slice(a, b).replace(HIDDEN, " ").replace(/\\[A-Za-z]+\*?/g, " ").match(/\p{L}{2,}/gu) ?? [];
    if (words.length >= 3) out.push({ from: from + a, to: from + b });
  };
  // Blank lines, displays, and lines that hold only a command end a paragraph.
  const breaks = /\n[ \t]*\n|\u0000[\s\u0000]*|^[ \t]*\\(?:begin|end|label|centering|includegraphics|input|include|vspace|hspace|maketitle|documentclass|usepackage|bibliography\w*|(?:re)?newcommand)(?![A-Za-z])[^\n]*$|(?=^[ \t]*\\(?:item|(?:sub)*section|chapter|paragraph|caption)(?![A-Za-z]))/gm;
  let start = 0;
  const flush = (end: number) => {
    let a = start;
    while (end - a > LONGEST) {
      // At the last sentence end that fits.
      const part = plain.slice(a, a + LONGEST);
      const cut = Math.max(...[". ", ".\n", "? ", "! "].map((s) => part.lastIndexOf(s)));
      const at = a + (cut > LONGEST / 4 ? cut + 1 : part.lastIndexOf(" ") > 0 ? part.lastIndexOf(" ") : LONGEST);
      add(a, at);
      a = at;
    }
    add(a, end);
  };
  for (const m of plain.matchAll(breaks)) {
    flush(m.index);
    start = m.index + m[0].length;
  }
  flush(plain.length);
  return out;
}

export interface Hidden {
  text: string;
  marks: string[];
}

/** The text with what a model mustn't touch replaced by [[1]], [[2]]… */
export function hide(text: string): Hidden {
  const marks: string[] = [];
  return { text: text.replace(HIDDEN, (m) => `[[${marks.push(m)}]]`), marks };
}

/** The bones of a text: its commands, braces and marks, which have to stay the same. */
const bones = (text: string) => (text.match(/\[\[\d+\]\]|\\[A-Za-z]+\*?|\\.|[{}&~]|(?<!\\)[%$#_^]/g) ?? []);

/** The model's answer with the hidden parts back, or why it can't be used. */
export function reveal(reply: string, asked: Hidden, mode: Mode, starts: boolean | null = null): { text: string; problem: "" } | { text: null; problem: string } {
  let text = reply.replace(/^\s*```[a-z]*\n?|\n?```\s*$/g, "").replace(/^\s*(corrected|revised|shortened)?\s*text\s*:\s*/i, "").trim().replace(/^["“]([\s\S]*)["”]$/, (m, inner: string) => (/^["“]/.test(asked.text) ? m : inner));
  // Marks nobody gave it, and remarks after a single paragraph.
  if (!asked.marks.length) text = text.replace(/\s*\[\[\d+\]\]/g, "");
  if (!/\n\s*\n/.test(asked.text)) text = text.split(/\n\s*\n/)[0].trim();
  if (!text) return { text: null, problem: "it gave no text" };
  text = tidy(text, starts);
  // Given part of a sentence, models write it as a whole one. "I" and names in capitals stay.
  if (starts === false && /^\p{Ll}/u.test(asked.text)) text = text.replace(/^\p{Lu}(?=\p{Ll}|\s)/u, (c, _at, all: string) => (/^I(?=\s)/.test(all) ? c : c.toLowerCase()));
  const [a, b] = [bones(asked.text), bones(text)];
  // Rewording may move a citation; it may not lose one.
  if (mode !== "grammar") {
    a.sort();
    b.sort();
  }
  if (a.length !== b.length || a.some((x, i) => x !== b[i])) return { text: null, problem: "it changed the LaTeX, a citation or a formula" };
  const size = text.length / Math.max(1, asked.text.length);
  // A few words more or less are a lot of a short sentence.
  const by = Math.abs(text.length - asked.text.length);
  if (by > 30 && (size > 1.6 || size < (mode === "shorter" ? 0.3 : 0.6))) return { text: null, problem: size > 1 ? "it added too much" : "it left out too much" };
  const numbers = (t: string) => (t.replace(/\[\[\d+\]\]/g, "").match(/\d+(?:[.,]\d+)*/g) ?? []).sort().join(" ");
  if (numbers(asked.text) !== numbers(text)) return { text: null, problem: "it changed a number" };
  return { text: text.replace(/\[\[(\d+)\]\]/g, (_, n: string) => asked.marks[Number(n) - 1]), problem: "" };
}

const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|cf|vs|al|etc|approx|resp|ca|Figs?|Eqs?|Secs?|Tabs?|Refs?|Dr|Prof|Mr|Mrs|Ms|No|St|\p{L})$/u;

/**
 * Whether the text at `at` begins a sentence, from what comes before it: true after a full stop,
 * a heading or a blank line, false in the middle of a sentence, null when either could be
 * meant (after a colon, in a list), where the writer's own choice stays.
 */
export function startsSentence(source: string, at: number): boolean | null {
  let before = source.slice(Math.max(0, at - 6000), at).replace(/(?<!\\)%[^\n]*/g, "");
  // A figure or table put into a paragraph doesn't end it.
  const float = /\s*\\begin\s*\{(figure|table|wrapfigure|wraptable)(\*?)\}(?:(?!\\begin\s*\{\1\2\})[\s\S])*\\end\s*\{\1\2\}[ \t]*\n?[ \t]*$/;
  for (let m = float.exec(before); m; m = float.exec(before)) before = before.slice(0, m.index) + (/\n[ \t]*\n\s*$/.test(before.slice(m.index, m.index + 20).match(/^\s*/)![0]) ? "\n\n" : " ");
  if (!before.trim() || /\n[ \t]*\n\s*$/.test(before)) return true;
  before = before.trimEnd();
  if (/[.!?]["”')}]*$/.test(before)) return !ABBREVIATION.test(before.replace(/[.!?]["”')}]*$/, ""));
  if (/\\begin\s*\{(?:document|abstract)\}$|\\maketitle$|\\(?:chapter|(?:sub)*section|paragraph)\*?\s*\{[^{}]*\}(?:\s*\\label\s*\{[^{}]*\})?$/.test(before)) return true;
  return /(?:[\p{L}\p{N},;$)~–-]|\\(?:end|[A-Za-z]*cite[A-Za-z]*|[A-Za-z]*ref|emph|text[a-z]+)\s*(?:\[[^\]]*\]\s*)*\{[^{}]*\})$/u.test(before) && !/\\item$/.test(before) ? false : null;
}

/**
 * Corrections that need no model, being wrong in any text: a sentence starting with a small
 * letter, "i am", a word typed twice, a space before a comma.
 */
export function tidy(text: string, starts: boolean | null): string {
  // Names such as iPhone and mRNA start small.
  const capital = (word: string) => (/^\p{Ll}\p{Ll}*(?:['’-]\p{Ll}+)*$/u.test(word) ? word[0].toUpperCase() + word.slice(1) : word);
  let out = text
    .replace(/(?<=\p{L})[ \t]+(?=[,;:.?!](?:\s|$))/gu, "")
    .replace(/(?<![\p{L}\d\\$])i(?=['’](?:m|ve|ll|d)\b| (?:am|was|have|had|will|would|can|could|do|did|think|hope|believe|want|need)\b)/gu, "I")
    .replace(/(?<![\p{L}\\-])(the|a|an|of|to|in|on|at|for|with|and|or|is|are|was|were|we|it|this|by|from|as|be) \1(?![\p{L}-])/giu, "$1")
    .replace(/([.!?]["”')]*)(\s+)(\p{Ll}[\p{L}'’-]*)/gu, (m, end: string, space: string, word: string, at: number, all: string) => (end[0] === "." && ABBREVIATION.test(all.slice(0, at)) ? m : end + space + capital(word)));
  if (starts) out = out.replace(/^(\p{Ll}[\p{L}'’-]*)/u, (w) => capital(w));
  return out;
}

/** The words that differ between a piece of the source and its new text, as changes to the source. */
export function wordEdits(source: string, piece: Piece, next: string): Edit[] {
  const words = (text: string, at: number) => [...text.matchAll(/\S+/g)].map((m) => ({ text: m[0], from: at + m.index, to: at + m.index + m[0].length }));
  const a = words(source.slice(piece.from, piece.to), piece.from);
  const b = words(next, 0);
  // Longest common run of words, by the usual table.
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i][j] = a[i].text === b[j].text ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const out: Edit[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i].text === b[j].text) {
      i++;
      j++;
      continue;
    }
    const [i0, j0] = [i, j];
    while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && a[i].text === b[j].text)) {
      if (j >= b.length || (i < a.length && table[i + 1][j] >= table[i][j + 1])) i++;
      else j++;
    }
    const insert = b.slice(j0, j).map((w) => w.text).join(" ");
    if (i > i0 && j > j0) out.push({ from: a[i0].from, to: a[i - 1].to, insert });
    else if (i > i0) {
      // Taken out with the space before it, or after it at the start.
      const from = i0 > 0 ? a[i0 - 1].to : a[i0].from;
      out.push({ from, to: i0 > 0 || i >= a.length ? a[i - 1].to : a[i].from, insert: "" });
    } else if (i0 > 0) out.push({ from: a[i0 - 1].to, to: a[i0 - 1].to, insert: ` ${insert}` });
    else out.push({ from: piece.from, to: piece.from, insert: `${insert} ` });
  }
  return out;
}

/** Whether a change touches a comment, which would swallow the words after it. */
export function touchesComment(source: string, e: Edit): boolean {
  const line = source.slice(source.lastIndexOf("\n", e.from - 1) + 1, e.to);
  return /(?<!\\)%/.test(line) || /(?<!\\)%/.test(e.insert);
}

export function applyEdits(source: string, edits: Edit[]): string {
  let out = source;
  for (const e of [...edits].sort((x, y) => y.from - x.from || y.to - x.to)) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

/** A selection grown to whole words, so a model never sees half of one. */
export function wholeWords(source: string, { from, to }: Piece): Piece {
  while (from > 0 && /\S/.test(source[from]) && /\S/.test(source[from - 1])) from--;
  while (to < source.length && /\S/.test(source[to - 1]) && /\S/.test(source[to])) to++;
  return { from, to };
}

/** The paragraph around a place: from the blank line before it to the one after. */
export function paragraphAt(source: string, at: number): Piece {
  const before = [...source.slice(0, at).matchAll(/\n[ \t]*\n/g)].at(-1);
  const after = /\n[ \t]*\n/.exec(source.slice(at));
  return { from: before ? before.index + before[0].length : 0, to: after ? at + after.index : source.length };
}
