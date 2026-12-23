// Turn a TeX log into a short list of problems with file and line.
//
// TeX logs are noisy and loosely structured. TeX runs with -file-line-error,
// which makes errors start with `path:line: message`. Warnings carry
// "on input line N" and are attributed to whichever file TeX had open at that
// point, tracked from the parentheses TeX prints when it opens and closes files.
import type { Diagnostic } from "../api";

const RANK = { error: 0, warning: 1, info: 2 } as const;
/** Lines of context after an error that are worth keeping (TeX's "l.12 ..." hints). */
const ERROR_CONTEXT = 2;

export function parseLog(log: string): Diagnostic[] {
  const lines = log.split(/\r?\n/);
  const files: Array<string | null> = [];
  const out: Diagnostic[] = [];
  /** The text after "Runaway argument?": where an unclosed argument starts. */
  let runaway: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (/^Runaway (argument|definition|text)\?/.test(line)) {
      // Up to the first paragraph break: the rest is the document TeX swallowed.
      runaway = (lines[i + 1] ?? "").split(/\s*\\par\b/)[0].trim().slice(0, 60) || null;
      continue;
    }

    const fle = fileLineError(line);
    if (fle) {
      fle.message = userNames(fle.message);
      // Pull in "l.<n> <text>" context to help the reader see the culprit.
      let near = false;
      for (const extra of lines.slice(i + 1, i + 1 + ERROR_CONTEXT + 3)) {
        if (extra.startsWith("l.")) {
          const sp = extra.indexOf(" ");
          const text = sp >= 0 ? extra.slice(sp + 1).trim() : "";
          if (text) fle.message = `${fle.message} (near "${text}")`;
          near = !!text;
          break;
        }
      }
      // "Paragraph ended before \includegraphics was complete" is reported at the blank line
      // that ended the paragraph; the runaway text shows where the argument began (see locate).
      if (runaway && !near && RUNAWAY_ERROR.test(fle.message)) fle.message += ` (near "${runaway}")`;
      runaway = null;
      pushUnique(out, fle);
      continue;
    }

    // "!pdfTeX error: /bin/busytex (file ecbx1095): Font ecbx1095 at 600 not found"
    const engineError = /^!\s*(?:pdfTeX|XeTeX|LuaTeX|xdvipdfmx)[^:]*error:\s*(?:\S+ \(file [^)]*\):\s*)?(.*)$/i.exec(line);
    if (engineError) {
      pushUnique(out, { severity: "error", file: null, line: null, message: engineError[1].trim() });
      continue;
    }

    if (line.startsWith("! ")) {
      // Error without file:line (e.g. a missing package before any file opened).
      let lineNo: number | null = null;
      for (const extra of lines.slice(i + 1, i + 9)) {
        if (extra.startsWith("l.")) {
          const n = parseInt(extra.slice(2).split(" ")[0], 10);
          lineNo = Number.isNaN(n) ? null : n;
          break;
        }
      }
      let message = userNames(stripLatexError(line.slice(2).trim()));
      // "File ended while scanning use of \textbf." names no line; the runaway text shows where it began.
      if (runaway && lineNo === null && RUNAWAY_ERROR.test(message)) message += ` (near "${runaway}")`;
      runaway = null;
      pushUnique(out, { severity: "error", file: current(files), line: lineNo, message });
      continue;
    }

    const d = warning(line, lines.slice(i + 1), current(files)) ?? badBox(line, current(files));
    if (d) pushUnique(out, d);

    trackFiles(line, files);
  }

  // Stable sort keeps the log's order within each severity.
  return out.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}

/** Errors TeX reports when an argument runs on because a } is missing. */
const RUNAWAY_ERROR = /ended while scanning use of|Paragraph ended before/;

/** LaTeX's internal names for commands people write, as TeX prints them in errors. */
const USER_NAMES: Array<[RegExp, string]> = [
  [/\\Gin@ii?\b/g, "\\includegraphics"],
  [/\\@caption\b|\\caption@[A-Za-z@]*/g, "\\caption"],
  [/\\@sect\b|\\@ssect\b/g, "\\section"],
  [/\\@footnotetext\b|\\@xfootnote\b/g, "\\footnote"],
  [/\\@begintheorem\b/g, "a theorem"],
  [/\\@xdblarg\b/g, "a command's argument"],
];

function userNames(message: string): string {
  for (const [re, name] of USER_NAMES) message = message.replace(re, name);
  return message;
}

function stripLatexError(s: string): string {
  return s.startsWith("LaTeX Error: ") ? s.slice("LaTeX Error: ".length) : s;
}

function pushUnique(out: Diagnostic[], d: Diagnostic) {
  // "Fatal error occurred, no output PDF" only repeats what the real error said.
  if (d.message.startsWith("==> Fatal error occurred")) return;
  if (!out.some((o) => o.severity === d.severity && o.file === d.file && o.line === d.line && o.message === d.message)) out.push(d);
}

function cleanPath(p: string): string {
  return p.trim().replace(/^(\.\/)+/, "").replace(/\\/g, "/");
}

/** `./chapters/intro.tex:14: Undefined control sequence.` */
function fileLineError(line: string): Diagnostic | null {
  const re = /:(\d+):/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const colon = m.index;
    const path = line.slice(0, colon);
    const looksLikeFile = (path.includes(".") && !path.includes(" ")) || path.startsWith("./");
    if (looksLikeFile && colon > 0) {
      return {
        severity: "error",
        file: cleanPath(path),
        line: parseInt(m[1], 10),
        message: stripLatexError(line.slice(colon + m[0].length).trim()),
      };
    }
    re.lastIndex = colon + 1;
  }
  return null;
}

function warning(line: string, following: string[], cur: string | null): Diagnostic | null {
  const at = line.indexOf("Warning: ");
  if (at < 0) return null;
  const head = line.slice(0, at);
  if (!["LaTeX", "Package", "Class", "pdfTeX"].some((k) => head.startsWith(k))) return null;

  // Warnings wrap onto continuation lines that start with "(pkgname)" padding.
  let message = line.slice(at + "Warning: ".length).trim();
  for (const next of following.slice(0, 4)) {
    const t = next.trimStart();
    if (t.startsWith("(") && t.includes(")") && !t.startsWith("(./")) {
      message += " " + t.slice(t.indexOf(")") + 1).trim();
    } else break;
  }

  const k = message.lastIndexOf("on input line ");
  let lineNo: number | null = null;
  if (k >= 0) {
    const n = parseInt(message.slice(k + "on input line ".length).replace(/\.$/, "").trim(), 10);
    lineNo = Number.isNaN(n) ? null : n;
  }
  const j = message.lastIndexOf(" on input line ");
  message = j >= 0 ? message.slice(0, j).trim() : message.replace(/\.+$/, "");

  return { severity: "warning", file: lineNo !== null ? cur : null, line: lineNo, message };
}

/** `Overfull \hbox (12.3pt too wide) in paragraph at lines 20--22` */
function badBox(line: string, cur: string | null): Diagnostic | null {
  if (!(line.startsWith("Overfull") || line.startsWith("Underfull"))) return null;
  const m = /at lines? (\d+)/.exec(line.slice(Math.max(line.lastIndexOf("at line"), 0)));
  const message = line.split(" in paragraph")[0].split(" detected")[0];
  return { severity: "info", file: cur, line: m ? parseInt(m[1], 10) : null, message: message.trim() };
}

/**
 * Follow TeX's "(./file.tex" ... ")" markers to know which file is being read.
 * Every "(" pushes an entry so nesting stays balanced; only project files
 * (paths starting with "./") carry a name.
 */
function trackFiles(line: string, files: Array<string | null>) {
  let rest = line;
  for (;;) {
    const pos = rest.search(/[()]/);
    if (pos < 0) return;
    if (rest[pos] === ")") {
      files.pop();
      rest = rest.slice(pos + 1);
      continue;
    }
    const after = rest.slice(pos + 1);
    let end = after.search(/[ ()[{]/);
    if (end < 0) end = after.length;
    const name = after.slice(0, end);
    files.push(name.startsWith("./") ? cleanPath(name) : null);
    rest = after.slice(end);
  }
}

/** The innermost project file TeX is reading. */
function current(files: Array<string | null>): string | null {
  for (let i = files.length - 1; i >= 0; i--) if (files[i]) return files[i];
  return null;
}

/**
 * Make diagnostic paths project-relative. TeX may print them relative to the
 * build folder or as absolute paths inside the engine's virtual file system.
 */
export function localize(diagnostics: Diagnostic[], projectDir: string, known: Set<string>): Diagnostic[] {
  const prefix = projectDir.replace(/\/+$/, "") + "/";
  return diagnostics.map((d) => {
    if (!d.file) return d;
    let f = d.file.startsWith(prefix) ? d.file.slice(prefix.length) : d.file;
    f = cleanPath(f);
    if (!known.has(f) && known.has(f + ".tex")) f += ".tex";
    return { ...d, file: known.has(f) ? f : null };
  });
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Give a line to errors TeX reported without one, when the log shows where
 * the problem starts: for "File ended while scanning use of \textbf" the
 * runaway argument's first words are found in the sources.
 */
export function locate(diagnostics: Diagnostic[], sources: Record<string, string>): Diagnostic[] {
  return diagnostics.map((d) => {
    if (d.severity !== "error") return d;
    const m = /use of (\\[A-Za-z@]+|\\.|a command's argument)\s*\.?\s*\(near "(.*)"\)$/.exec(d.message) ?? /before (\\[A-Za-z@]+)\s+was complete\.?\s*\(near "(.*)"\)$/.exec(d.message);
    if (!m) return d;
    const [, cmd, text] = m;
    // \@xdblarg (shown as "a command's argument") reads the argument of \section, \subsection,
    // \caption and others: any command can be the one, and the source says which.
    const anyCmd = !cmd.startsWith("\\");
    // TeX prints the argument as tokens: up to the first control sequence or \par, it's the source text.
    const start = text.split(/\s\\|\\par\b/)[0].trim().slice(0, 40);
    if (!start) return d;
    const words = start.split(/\s+/).map(escapeRe).join("\\s+");
    // The command followed by the text; else the text alone, which is where a later argument ran away (\frac{1}{2$).
    const command = anyCmd ? "\\\\[A-Za-z@]+\\*?" : escapeRe(cmd);
    const patterns = [new RegExp(`${command}\\s*(?:\\[[^\\]]*\\]\\s*)?${words}`, "g"), new RegExp(words, "g")];
    // Name the command the argument belongs to, once it's found.
    const named = (found: RegExpMatchArray | null, at: Diagnostic): Diagnostic => {
      const used = anyCmd && found ? /^\\[A-Za-z@]+\*?/.exec(found[0])?.[0] : undefined;
      return used ? { ...at, message: at.message.replace("a command's argument", used) } : at;
    };
    const lineAt = (source: string, index: number) => source.slice(0, index).split("\n").length;

    if (d.line !== null && d.file && sources[d.file] !== undefined) {
      // TeX gave the line where it noticed (the end of the paragraph or file). The argument began
      // at a use before it: the one followed by most of what TeX swallowed, as the same file or
      // text can appear more than once. TeX respaces what it prints, so spaces are ignored.
      const source = sources[d.file];
      const swallowed = text.slice(text.indexOf(start)).replace(/\\ETC\.?$/, "").replace(/\s+/g, "");
      for (const pattern of patterns) {
        let best: { line: number; score: number; found: RegExpMatchArray } | null = null;
        for (const found of source.matchAll(pattern)) {
          const line = lineAt(source, found.index ?? 0);
          if (line > d.line) break;
          const after = source.slice((found.index ?? 0) + found[0].indexOf(start.split(/\s+/)[0])).replace(/%[^\n]*/g, "").replace(/\s+/g, "");
          let score = 0;
          while (score < swallowed.length && after[score] === swallowed[score]) score++;
          if (!best || score >= best.score) best = { line, score, found };
        }
        if (best) return named(best.found, { ...d, line: best.line });
      }
      return d;
    }
    if (d.line !== null) return d;
    const files = Object.keys(sources).sort((a, b) => (a === d.file ? -1 : b === d.file ? 1 : 0));
    for (const pattern of patterns) {
      for (const file of files) {
        pattern.lastIndex = 0;
        const found = pattern.exec(sources[file]);
        if (found) return named(found, { ...d, file, line: lineAt(sources[file], found.index) });
      }
    }
    return d;
  });
}
