/**
 * The \begin/\end structure of LaTeX sources, for mistakes TeX notices only much later:
 * a missing \end{figure} shows up as "Not in outer par mode" at the next figure, or at
 * \end{document}, nowhere near where the figure is.
 */
import type { Diagnostic } from "../api";

/** Floats can't hold other floats, so a float starting inside one means the first wasn't closed. */
const FLOATS = new Set(["figure", "figure*", "table", "table*", "sidewaysfigure", "sidewaystable", "algorithm", "listing"]);
const LISTS = new Set(["itemize", "enumerate", "description", "compactitem", "compactenum", "inparaenum"]);
/** Environments that never hold a \section, so one starting inside them means they weren't closed. */
const NO_SECTIONS = new Set([
  ...FLOATS, ...LISTS,
  "center", "flushleft", "flushright", "quote", "quotation", "verse", "abstract", "minipage", "subfigure",
  "tabular", "tabular*", "tabularx", "longtable", "array",
  "equation", "equation*", "align", "align*", "gather", "gather*", "multline", "multline*", "eqnarray", "eqnarray*",
  "tikzpicture", "proof", "theorem", "lemma", "definition", "proposition", "corollary", "remark", "example",
]);
/** Environments whose content isn't LaTeX. */
const VERBATIM = new Set(["verbatim", "verbatim*", "Verbatim", "lstlisting", "minted", "comment"]);
const SECTION = /^\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*[[{]/;

export interface StructureProblem {
  kind: "unclosed" | "unopened";
  env: string;
  /** Line of the \begin that's never closed, or of the \end that has no \begin. */
  line: number;
  /** Line where the structure shows the problem. */
  noticed: number;
  /** What was found there, in words. */
  reason: string;
}

interface Token {
  kind: "begin" | "end" | "section" | "document-end";
  env: string;
  line: number;
}

/** A line without its comment (a % not escaped as \%). */
export function uncommented(line: string): string {
  const m = /(^|[^\\])(\\\\)*%/.exec(line);
  return m ? line.slice(0, m.index + m[0].length - 1) : line;
}

function tokens(source: string): Token[] {
  const lines = source.split("\n");
  const out: Token[] = [];
  // In a file with \begin{document}, the preamble only defines things: start after it.
  let first = lines.findIndex((l) => /\\begin\s*\{document\}/.test(uncommented(l)));
  first = first < 0 ? 0 : first + 1;
  let verbatim: string | null = null;
  for (let i = first; i < lines.length; i++) {
    const text = uncommented(lines[i]);
    if (verbatim) {
      if (text.includes(`\\end{${verbatim}}`)) verbatim = null;
      continue;
    }
    // Definitions hold \begin or \end on their own (\newcommand\bfig{\begin{figure}}).
    if (/\\(re)?new(command|environment)|\\def\s*\\|\\let\s*\\/.test(text)) continue;
    const trimmed = text.trim();
    if (SECTION.test(trimmed)) out.push({ kind: "section", env: "", line: i + 1 });
    for (const m of text.matchAll(/\\(begin|end)\s*\{([^}]+)\}/g)) {
      const env = m[2].trim();
      if (env === "document") {
        if (m[1] === "end") out.push({ kind: "document-end", env, line: i + 1 });
        continue;
      }
      if (m[1] === "begin" && VERBATIM.has(env)) {
        // Its content isn't LaTeX, up to its \end.
        if (!text.slice((m.index ?? 0) + m[0].length).includes(`\\end{${env}}`)) verbatim = env;
        break;
      }
      out.push({ kind: m[1] as "begin" | "end", env, line: i + 1 });
    }
  }
  return out;
}

/** Environments left open or closed without being opened, in the order they appear. */
export function structureProblems(source: string): StructureProblem[] {
  const lines = source.split("\n");
  // \beign{center} or \edn{figure}: a misspelled \begin or \end, which TeX reports where it is.
  const misspelled = (word: "begin" | "end", env: string, from: number, to: number) =>
    lines.slice(Math.max(0, from - 1), Math.max(0, to)).some((l) =>
      [...uncommented(l).matchAll(/\\([A-Za-z]+)\s*\{([^}]+)\}/g)].some((m) => m[2].trim() === env && m[1] !== word && m[1] !== "begin" && m[1] !== "end" && distance(m[1], word) <= 2));
  const out: StructureProblem[] = [];
  const stack: Array<{ env: string; line: number }> = [];
  const close = (from: number, noticed: number, reason: string) => {
    for (const open of stack.splice(from).reverse()) {
      if (!misspelled("end", open.env, open.line + 1, noticed)) out.push({ kind: "unclosed", env: open.env, line: open.line, noticed, reason });
    }
  };
  for (const t of tokens(source)) {
    if (t.kind === "begin") {
      if (FLOATS.has(t.env)) {
        const outer = stack.findIndex((s) => FLOATS.has(s.env));
        if (outer >= 0) close(outer, t.line, `another ${t.env} starts at line ${t.line}`);
      }
      stack.push({ env: t.env, line: t.line });
    } else if (t.kind === "end") {
      const at = stack.map((s) => s.env).lastIndexOf(t.env);
      if (at >= 0 && at === stack.length - 1) stack.pop();
      else if (at >= 0) {
        close(at + 1, t.line, `\\end{${t.env}} at line ${t.line} closes the environment around it`);
        stack.pop();
      }
      else if (stack.length && similar(stack[stack.length - 1].env, t.env)) {
        // \begin{itemize} ... \end{enumerate}: a misnamed \end, which TeX reports at the right line.
        stack.pop();
      } else if (!misspelled("begin", t.env, 1, t.line - 1)) {
        out.push({ kind: "unopened", env: t.env, line: t.line, noticed: t.line, reason: `there is no \\begin{${t.env}} before it` });
      }
    } else if (t.kind === "section") {
      const inside = stack.findIndex((s) => NO_SECTIONS.has(s.env));
      if (inside >= 0) close(inside, t.line, `a new section starts at line ${t.line}`);
    } else {
      close(0, t.line, `\\end{document} is at line ${t.line}`);
    }
  }
  const end = source.split("\n").length;
  close(0, end, `the file ends at line ${end}`);
  return out.sort((a, b) => a.line - b.line);
}

/** Levenshtein distance between two short words. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Environment names a typo apart (itemize/itemise, enumerate/enumarate): a misnamed \end, not a missing one. */
function similar(a: string, b: string): boolean {
  if (FLOATS.has(a) && FLOATS.has(b)) return true;
  if (LISTS.has(a) && LISTS.has(b)) return true;
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return same >= 3;
}

export function problemMessage(p: StructureProblem): string {
  return p.kind === "unclosed"
    ? `\\begin{${p.env}} is never closed: ${p.reason}.`
    : `\\end{${p.env}} has no matching \\begin{${p.env}}: ${p.reason}.`;
}

/** The environment and the line TeX noticed, from a message made by problemMessage. */
export function parseProblem(message: string): { kind: "unclosed" | "unopened"; env: string; noticed: number | null } | null {
  const m = /^\\(begin|end)\{([^}]+)\} (is never closed|has no matching)/.exec(message);
  if (!m) return null;
  const at = /at line (\d+)/.exec(message);
  return { kind: m[1] === "begin" ? "unclosed" : "unopened", env: m[2], noticed: at ? Number(at[1]) : null };
}

/**
 * Put structure problems first in a failed build's list, at the line where the mistake is.
 * TeX's own reports of the same problem get a pointer to it, or go when they repeat it.
 */
/** Errors an unclosed environment causes further on, wherever TeX then is. */
const CONSEQUENCE = /^(Not in outer par mode|Float\(s\) lost|You can't use `\\end' in internal vertical mode|Missing \} inserted|Too many \}'s|Extra \}, or forgotten|Lonely \\item|Something's wrong--perhaps a missing \\item)/;

export function explainStructure(found: Diagnostic[], sources: Record<string, string>): Diagnostic[] {
  if (!found.some((d) => d.severity === "error")) return found;
  const added: Diagnostic[] = [];
  let rest = found;
  for (const [file, source] of Object.entries(sources)) {
    for (const p of structureProblems(source)) {
      added.push({ severity: "error", file, line: p.line, message: problemMessage(p) });
      rest = rest.flatMap((d) => {
        if (d.file !== file) return [d];
        // "\begin{figure} on input line 9 ended by \end{document}." says the same thing.
        const ended = /^\\begin\{([^}]+)\} on input line (\d+) ended by/.exec(d.message);
        if (ended && ended[1] === p.env && Number(ended[2]) === p.line) return [];
        const follows = d.line === p.noticed || (p.kind === "unclosed" && d.line !== null && d.line > p.line && CONSEQUENCE.test(d.message));
        if (d.severity === "error" && follows && !d.message.includes("(because")) {
          return [{ ...d, message: `${d.message} (because \\${p.kind === "unclosed" ? "begin" : "end"}{${p.env}} on line ${p.line} ${p.kind === "unclosed" ? "is never closed" : "has no \\begin"})` }];
        }
        return [d];
      });
    }
  }
  return added.length ? [...added, ...rest] : found;
}

// ---- Where the missing line goes ---------------------------------------

/** Lines that belong in a float: commands such as \centering, \caption, \label, \includegraphics. */
const FLOAT_LINE = /^\\(?!(part|chapter|section|subsection|subsubsection|paragraph|item)\b)[A-Za-z@]+/;

function braceDelta(text: string): number {
  let d = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") d++;
    else if (text[i] === "}") d--;
  }
  return d;
}

/**
 * The line (1-based) after which the missing \end{env} of the \begin at `line` goes:
 * after the last line that can belong to it, before `noticed` where the structure broke.
 */
export function closingLine(source: string, line: number, env: string, noticed: number): number {
  const lines = source.split("\n");
  const isFloat = FLOATS.has(env);
  const isList = LISTS.has(env);
  let last = line;
  let braces = braceDelta(uncommented(lines[line - 1] ?? ""));
  let inner = 0;
  const limit = Math.min(noticed - 1, lines.length);
  const nextText = (from: number) => {
    for (let j = from; j < limit; j++) {
      const t = uncommented(lines[j]).trim();
      if (t) return t;
    }
    return "";
  };
  for (let i = line; i < limit; i++) {
    const text = uncommented(lines[i]);
    const t = text.trim();
    const continued = braces > 0 || inner > 0;
    for (const m of text.matchAll(/\\(begin|end)\s*\{([^}]+)\}/g)) inner += m[1] === "begin" ? 1 : -1;
    braces += braceDelta(text);
    if (continued) {
      last = i + 1;
      continue;
    }
    if (!t) {
      // A blank or comment line ends the environment unless what follows still belongs to it.
      const next = nextText(i + 1);
      if (!next) break;
      if (isFloat && FLOAT_LINE.test(next)) continue;
      if (isList && /^\\(item\b|begin|end)/.test(next)) continue;
      break;
    }
    if (SECTION.test(t)) break;
    if (isFloat && !FLOAT_LINE.test(t) && !/^\\(begin|end)\b/.test(t)) break;
    if (inner < 0) break;
    last = i + 1;
  }
  return last;
}

/**
 * The line (1-based) before which the missing \begin{env} of the \end at `line` goes:
 * the first line of the block of float lines just above it.
 */
export function openingLine(source: string, line: number, env: string): number {
  const lines = source.split("\n");
  let first = line;
  for (let i = line - 2; i >= 0; i--) {
    const t = uncommented(lines[i]).trim();
    if (!t || SECTION.test(t) || /\\(begin|end)\s*\{/.test(t)) break;
    if (FLOATS.has(env) && !FLOAT_LINE.test(t) && braceDelta(t) >= 0) break;
    first = i + 1;
  }
  return first;
}
