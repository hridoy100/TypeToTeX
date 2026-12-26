// The paper as a list of pieces to read aloud, in printed order, each with its place in the source.
import { readProject, type Passage, type TableData } from "../project/map";
import { uncommented } from "../tex/structure";
import { partsOf } from "../chat/chat";
import { group } from "./formula";
import { expand, macrosIn, says, sentences, speech, symbols, THEOREMS, type Speaking } from "./speech";

export interface Place {
  file: string;
  /** Offsets into the file as it was when the reading began. */
  from: number;
  to: number;
  source: string;
}

export interface Piece {
  /** What to say, worked out when it's this piece's turn. */
  text: (formula: Speaking["formula"]) => string;
  place: Place | null;
  /** A section begins here. */
  heading?: boolean;
}

/** Commands in front of a sentence that print nothing. */
const SILENT = new RegExp(String.raw`^(?:\s|\\(?!begin\s*\{(?:${THEOREMS})\*?\})(?:begin|end|label|vspace|hspace|input|include|pagestyle|thispagestyle)\*?\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}(?:\[[^\]]*\])?|\\(?:maketitle|centering|noindent|item|par|newpage|clearpage|tableofcontents|small|bigskip|medskip|smallskip)(?![A-Za-z]))+`, "i");

const many = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;
const stop = (text: string) => (/[.!?:]$/.test(text) ? text : `${text}.`);

/** A table: its size, then each row with the names of its columns. */
export function tableSpeech(t: TableData): string[] {
  const named = t.columns.filter(Boolean).length > 1;
  return [
    `${many(t.rows.length, "row")} and ${many(t.columns.length, "column")}.`,
    ...t.rows.map((row, i) => {
      const cells = row.slice(1).map((c, k) => (c ? `${named && t.columns[k + 1] ? `${t.columns[k + 1]}: ` : ""}${says(c) ? c : "no value"}` : "")).filter(Boolean);
      return stop(symbols(`${row[0] || `Row ${i + 1}`}${cells.length ? `. ${cells.join(", ")}` : ""}`));
    }),
  ];
}

/** The author's description of a figure for people who can't see it. */
export function descriptionIn(latex: string): string {
  const found: string[] = [];
  for (const m of latex.matchAll(/\\Description\s*(?:\[[^\]]*\])?\s*(?=\{)|\balt\s*=\s*(?=\{)/g)) found.push(group(latex, m.index + m[0].length) ?? "");
  return found.map((d) => d.trim()).filter(Boolean).map(stop).join(" ");
}

export function readPaper(files: Record<string, string>, main: string | null, from: string | null): Piece[] {
  const map = readProject(files, main);
  // A file the paper doesn't use is read by itself.
  const alone = from !== null && !map.used.has(from) && map.passages.some((p) => p.file === from && p.kind !== "overview");
  const wanted = (file: string) => (alone ? file === from : map.used.has(file));
  const macros = macrosIn(Object.entries(files).filter(([f]) => /\.(?:tex|sty|cls)$/.test(f)).map(([, t]) => t));
  const said = (latex: string) => (formula: Speaking["formula"]) => speech(latex, { names: map.names, macros, formula });
  const starts = new Map<string, number[]>();
  const lineStart = (file: string, line: number) => {
    let at = starts.get(file);
    if (!at) {
      at = [0];
      for (let i = files[file].indexOf("\n"); i >= 0; i = files[file].indexOf("\n", i + 1)) at.push(i + 1);
      starts.set(file, at);
    }
    return at[Math.min(line, at.length) - 1];
  };
  const place = (file: string, start: number, end: number): Place => ({ file, from: start, to: end, source: files[file].slice(start, end) });
  /** Whole lines, without the space around them. */
  const lines = (p: { file: string; line: number; end: number }) => {
    const start = lineStart(p.file, p.line);
    const text = files[p.file].slice(start, p.end < files[p.file].split("\n").length ? lineStart(p.file, p.end + 1) : undefined);
    return place(p.file, start + (text.length - text.trimStart().length), start + text.trimEnd().length);
  };
  const out: Piece[] = [];

  const paragraph = (p: Passage, latex: string) => {
    // The passage's lines are the file's, but may have lost their beginning or a comment.
    const own = latex.split("\n");
    const at: number[] = [0];
    for (const l of own) at.push(at.at(-1)! + l.length + 1);
    const inFile = (offset: number) => {
      let k = 0;
      while (k + 1 < own.length && at[k + 1] <= offset) k++;
      const start = lineStart(p.file, p.line + k);
      const next = files[p.file].indexOf("\n", start);
      const line = files[p.file].slice(start, next < 0 ? undefined : next);
      // A run-in heading, \paragraph{Setup}, is put in other words, but the rest of its line isn't.
      const same = line.indexOf(own[k]);
      const lost = same >= 0 ? same : Math.max(0, uncommented(line).length - own[k].length);
      return start + Math.min(line.length, lost + offset - at[k]);
    };
    for (const { from, to } of sentences(latex)) {
      const s = { from: from + (SILENT.exec(latex.slice(from, to))?.[0].length ?? 0), to };
      if (says(latex.slice(s.from, s.to))) out.push({ text: said(latex.slice(s.from, s.to)), place: place(p.file, inFile(s.from), Math.max(inFile(s.from), inFile(s.to - 1) + 1)) });
    }
  };

  map.passages.forEach((p, i) => {
    for (const h of map.headings) {
      if (h.at !== i || !wanted(h.file)) continue;
      // "3.1 Setup"; a paragraph's own heading is read with its text.
      if (h.level < 5) out.push({ heading: true, text: () => stop(/^[\dA-Z][\d.]*\s/.test(h.name) && /^(?:\d|[A-Z](?:\.|\s))/.test(h.name) ? `Section ${h.name.replace(/\s/, ". ")}` : h.name), place: lines({ file: h.file, line: h.line, end: h.line }) });
    }
    if (!wanted(p.file) || p.kind === "overview" || p.kind === "reference") return;
    const latex = map.source.get(p) ?? "";
    const where = lines(p);
    const [name] = p.name.split(":");
    if (p.kind === "text") paragraph(p, latex);
    else if (p.kind === "equation") out.push({ place: where, text: (f) => (says(name) && !name.startsWith("Unnumbered") ? `${name}: ` : "") + stop(f(expand(latex, macros)) || said(latex)(f) || "a formula that couldn't be read") });
    else if (p.kind === "figure") {
      const description = descriptionIn(where.source);
      out.push({ place: where, text: (f) => [stop(name.startsWith("Unnumbered") ? "A figure" : name), says(latex) ? stop(said(latex)(f)) : "", description ? `Description: ${said(description)(f)}` : "It has no description for screen readers."].filter(Boolean).join(" ") });
    } else if (p.kind === "table") {
      const caption = p.name.slice(name.length + 2);
      const at = /\\caption(?:of\s*\{[^{}]*\})?\s*(?:\[[^\]]*\])?\s*(?=\{)/.exec(latex);
      const own = at ? group(latex, at.index + at[0].length) : null;
      out.push({ place: where, text: (f) => [stop(name.startsWith("Unnumbered") ? "A table" : name), own ? stop(said(own)(f)) : caption].filter(Boolean).join(" ") });
      if (p.tables?.length) for (const t of p.tables) for (const text of tableSpeech(t)) out.push({ place: where, text: () => text });
      else out.push({ place: where, text: () => symbols(p.text) });
    } else out.push({ place: where, text: () => `${name === "Code" ? "Code" : `Code: ${name}`}, ${many(p.end - p.line - 1, "line")}, not read.` });
  });
  return out;
}

/** Where to begin: the piece the cursor is in, or the next one. */
export function startAt(pieces: Piece[], file: string | null, offset: number): number {
  const here = pieces.map((p, i) => ({ p: p.place, i })).filter((x) => x.p?.file === file);
  if (!here.length) return 0;
  const next = here.find((x) => x.p!.to >= offset);
  return next ? next.i : here.at(-1)!.i;
}

/** Only what's selected; a sentence or a paragraph that's cut stays cut. */
export function selected(pieces: Piece[], files: Record<string, string>, main: string | null, file: string, from: number, to: number): Piece[] {
  const text = files[file].slice(from, to);
  const inside = pieces.filter((p) => p.place?.file === file && p.place.from < to && p.place.to > from);
  const whole = inside.filter((p) => p.place!.from >= from && p.place!.to <= to);
  if (whole.length && whole.length === inside.length) return inside;
  // Part of a formula, a table or a sentence: just those words.
  const names = readProject(files, main).names;
  const macros = macrosIn(Object.values(files));
  const cut = (a: number, b: number): Piece[] => sentences(files[file].slice(a, b)).map((s) => ({ text: (formula) => speech(files[file].slice(a + s.from, a + s.to).replace(/(^|[^\\])%.*$/gm, "$1"), { names, macros, formula }), place: { file, from: a + s.from, to: a + s.to, source: files[file].slice(a + s.from, a + s.to) } }));
  if (!whole.length) return says(text) ? cut(from, to) : [];
  return [...cut(from, whole[0].place!.from), ...inside.filter((p) => whole.includes(p)), ...cut(whole.at(-1)!.place!.to, to)];
}

const SIGNS: Record<string, string> = { "\\": "backslash", _: "underscore", $: "dollar", "^": "caret", "&": "ampersand", "%": "percent", "#": "hash", "~": "tilde" };
/** Code as someone would tell it to you: "backslash usepackage booktabs". */
const codeSpeech = (code: string) => code.replace(/,(?=\S)/g, ", ").replace(/[\\_$^&%#~]/g, (c) => ` ${SIGNS[c]} `).replace(/[{}[\]]+/g, " ").replace(/\s+/g, " ").trim();

/** Code and formulas in a line of Markdown. Prices such as $5 and $10 are no formula. */
const HELD = /(`[^`]+`|\$\$.*?\$\$|\\\[.*?\\\]|\\\(.*?\\\)|(?<!\\)\$(?=[^\s$])(?:\\.|[^$\\])*?(?<=\S)\$(?!\d))/;
const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹";

/** A line of Markdown as LaTeX. */
function fromMarkdown(line: string): string {
  return line.replace(/^\s*(?:>\s*)*(?:(?:#+|[-*•])\s+)?/, "").replace(/^(\d+)[.)]\s+/, "$1: ").split(HELD).map((t, i) => {
    if (i % 2) return t[0] === "`" ? codeSpeech(t.slice(1, -1)) : t;
    return t
      .replace(/!?\[([^\]]+)\]\((?:https?:|\/|#)[^)\s]*\)/g, "$1")
      .replace(/\s*\[\d+\]/g, "").replace(/\*\*|__|`/g, "")
      .replace(/(^|[^\w*])\*([^\s*][^*]*)\*(?!\w)/g, "$1$2").replace(/(^|[^\w\\])_([^\s_][^_]*)_(?!\w)/g, "$1$2")
      .replace(/\p{Extended_Pictographic}\uFE0F?/gu, "")
      .replace(/(?<!\\)[%&#_$]/g, "\\$&")
      .replace(/https?:\/\/[^\s)\]}>]*[^\s)\]}>.,;:!?]/g, "\\url{$&}")
      .replace(/(\d)([⁻]?)([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_m, n: string, minus: string, up: string) => `${n}^${minus && "-"}${[...up].map((c) => RAISED.indexOf(c)).join("")}`)
      .replace(/\b(\d+)\^\{?([-−]?\d+)\}?/g, "$$$1^{$2}$$");
  }).join("");
}

/** An answer of the AI, which is Markdown with LaTeX in it. */
export function answerPieces(markdown: string): Piece[] {
  const out: Piece[] = [];
  for (const part of partsOf(markdown)) {
    if (part.kind === "table") for (const text of tableSpeech(part.table)) out.push({ text: () => text, place: null });
    else if (part.kind === "code") {
      const code = part.text.trim();
      const text = /\n/.test(code) || code.length > 120 || !says(code) ? "A block of LaTeX, not read." : codeSpeech(code);
      out.push({ text: () => text, place: null });
    } else for (const line of part.text.replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]/g, (m) => m.replace(/\s*\n\s*/g, " ")).split("\n")) {
      const latex = fromMarkdown(line);
      for (const s of sentences(latex)) {
        const own = latex.slice(s.from, s.to);
        if (says(own)) out.push({ text: (formula) => speech(own, { formula }), place: null });
      }
    }
  }
  return out;
}

/** Where `source` is now, in a text that may have been edited since: the place closest to `from`. */
export function nearest(text: string, source: string, from: number): number | null {
  if (text.startsWith(source, from)) return from;
  const before = text.lastIndexOf(source, from);
  const after = text.indexOf(source, from);
  if (before < 0 || after < 0) return before < 0 && after < 0 ? null : Math.max(before, after);
  return from - before < after - from ? before : after;
}
