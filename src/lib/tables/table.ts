/**
 * Reads LaTeX tables (tabular, tabular*, tabularx) into rows and cells, and writes them
 * back cleaner, sorted, swapped or narrower. Plain logic with no TeX in it. Anything it
 * doesn't fully understand is refused with a reason, never guessed at.
 */

export interface Column {
  /** Vertical lines, @{...} and !{...} before the column. */
  before: string;
  /** >{...} in front of the column type. */
  pre: string;
  type: string;
  /** The type's arguments, such as {3cm} for p. */
  args: string;
  /** <{...} after it. */
  post: string;
}

export interface Rule {
  text: string;
  kind: "full" | "partial" | "space";
}

export interface Row {
  cells: string[];
  /** Extra space asked for after the row, such as [2pt]. */
  gap: string;
  /** Rules above the row. */
  rules: Rule[];
  /** Comment lines above the row. */
  notes: string[];
  /** A comment after the row's \\. */
  tail: string;
}

export interface Table {
  env: string;
  /** Where \begin{tabular} starts and \end{tabular} ends in the source. */
  from: number;
  to: number;
  /** 1-based lines of the same. */
  line: number;
  endLine: number;
  pos: string;
  /** Width argument of tabular* and tabularx. */
  width: string | null;
  columns: Column[];
  /** The same after the last column. */
  after: string;
  /** Vertical lines in the column list. */
  bars: boolean;
  rows: Row[];
  /** What comes after the last row. */
  foot: { rules: Rule[]; notes: string[] };
  indent: string;
  /** The table or table* around it. */
  float: { env: string; from: number; to: number } | null;
  /** Font size and spacing commands in the float that apply to the table. */
  setup: string;
  /** Inside \resizebox or similar, which already sets its width. */
  scaled: boolean;
  /** Text size and spacing set in a group right around the table, which is then part of it. */
  look: Look;
  /** Whether joined rows are written with \multirow; if not, with plain LaTeX that needs no package. */
  multirow: boolean;
}

export interface Look {
  size: string;
  /** \tabcolsep, such as 4pt. */
  colsep: string;
  /** \arraystretch. */
  stretch: string;
}

export interface Found {
  line: number;
  endLine: number;
  table: Table | null;
  /** Why the table can't be handled, when `table` is null. */
  problem: string;
}

class Unsupported extends Error {}

// ---- Reading ----------------------------------------------------------

const VERBATIM = /\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|comment)\}[\s\S]*?\\end\{\1\}/g;

/** The source with comments and verbatim text blanked out, every other character in place. */
export function masked(source: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  return source
    .replace(VERBATIM, blank)
    .replace(/(^|[^\\])((?:\\\\)*)(%[^\n]*)/gm, (_, a: string, b: string, c: string) => a + b + blank(c));
}

/** The index after the group opening at `at` ("{" or "["), or -1 if it never closes. */
function groupEnd(text: string, at: number): number {
  const close = text[at] === "{" ? "}" : "]";
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (i > at && depth === 0 && c === close) return i + 1;
    else if (c === "{" && i > at) depth++;
    else if (c === "}") depth--;
  }
  return -1;
}

const skipSpace = (text: string, at: number) => {
  while (/\s/.test(text[at] ?? "")) at++;
  return at;
};

/** Read a {...} argument at `at`, after any spaces. */
function braced(text: string, at: number): { text: string; end: number } | null {
  const open = skipSpace(text, at);
  if (text[open] !== "{") return null;
  const end = groupEnd(text, open);
  return end < 0 ? null : { text: text.slice(open + 1, end - 1), end };
}

export function parseColumns(spec: string): { columns: Column[]; after: string; bars: boolean } {
  const columns: Column[] = [];
  let before = "";
  let pre = "";
  let bars = false;
  const need = (at: number) => {
    const g = braced(spec, at);
    if (!g) throw new Unsupported("its column list couldn't be read");
    return g;
  };
  for (let i = 0; i < spec.length; ) {
    const c = spec[i];
    if (/\s/.test(c)) i++;
    else if (c === "|") {
      bars = true;
      before += "|";
      i++;
    } else if (c === "@" || c === "!") {
      const g = need(i + 1);
      before += `${c}{${g.text}}`;
      i = g.end;
    } else if (c === ">") {
      const g = need(i + 1);
      pre += `>{${g.text}}`;
      i = g.end;
    } else if (c === "<") {
      const g = need(i + 1);
      const last = columns.at(-1);
      if (!last) throw new Unsupported("its column list couldn't be read");
      last.post += `<{${g.text}}`;
      i = g.end;
    } else if (c === "*") {
      const n = need(i + 1);
      const what = need(n.end);
      const times = Number(n.text);
      if (!Number.isInteger(times) || times < 1 || times > 100) throw new Unsupported("its column list couldn't be read");
      spec = spec.slice(0, i) + what.text.repeat(times) + spec.slice(what.end);
    } else if (/[A-Za-z]/.test(c)) {
      let end = i + 1;
      while (spec[end] === "{" || spec[end] === "[") {
        const next = groupEnd(spec, end);
        if (next < 0) throw new Unsupported("its column list couldn't be read");
        end = next;
      }
      columns.push({ before, pre, type: c, args: spec.slice(i + 1, end), post: "" });
      before = pre = "";
      i = end;
    } else throw new Unsupported("its column list couldn't be read");
  }
  return { columns, after: before, bars };
}

const RULES: Array<[RegExp, Rule["kind"]]> = [
  [/^\\(hline|toprule|midrule|bottomrule)(?![A-Za-z])(\s*\[[^\]]*\])?/, "full"],
  [/^\\(Xhline|hhline)\s*\{[^}]*\}/, "full"],
  [/^\\specialrule\s*\{[^}]*\}\s*\{[^}]*\}\s*\{[^}]*\}/, "full"],
  [/^\\cline\s*\{[^}]*\}/, "partial"],
  [/^\\cmidrule(?![A-Za-z])\s*(\[[^\]]*\])?\s*(\([^)]*\))?\s*\{[^}]*\}/, "partial"],
  [/^\\addlinespace(?![A-Za-z])(\s*\[[^\]]*\])?/, "space"],
  [/^\\noalign\s*\{[^{}]*\}/, "space"],
];

function parseBody(body: string): Pick<Table, "rows" | "foot"> {
  const rows: Row[] = [];
  let cells: string[] = [];
  let cell = "";
  let rules: Rule[] = [];
  let notes: string[] = [];
  let depth = 0;
  let envs = 0;
  /** True from a row's \\ to the end of its line. */
  let sameLine = false;
  const atStart = () => cells.length === 0 && cell.trim() === "";
  const endRow = (gap: string) => {
    cells.push(cell);
    rows.push({ cells: cells.map((c) => c.trim().replace(/\s*\n\s*/g, " ")), gap, rules, notes, tail: "" });
    cells = [];
    cell = "";
    rules = [];
    notes = [];
    sameLine = true;
  };
  for (let i = 0; i < body.length; ) {
    const c = body[i];
    const top = depth === 0 && envs === 0;
    if (c === "%") {
      let end = body.indexOf("\n", i);
      if (end < 0) end = body.length;
      const text = body.slice(i, end).trimEnd();
      if (atStart()) {
        if (sameLine && rows.length && !rules.length) rows[rows.length - 1].tail = text;
        else notes.push(text);
      } else if (text !== "%") throw new Unsupported("a row has a comment in the middle of it");
      // The line break after a comment is part of it, with the next line's indent.
      i = atStart() ? end : skipSpace(body, end);
      continue;
    }
    if (c === "\n") sameLine = false;
    if (c === "\\") {
      const rest = body.slice(i);
      if (top && atStart()) {
        const rule = RULES.map(([re, kind]) => ({ m: re.exec(rest), kind })).find((r) => r.m);
        if (rule?.m) {
          rules.push({ text: rule.m[0], kind: rule.kind });
          i += rule.m[0].length;
          continue;
        }
      }
      const end = top ? /^(?:\\\\\*?|\\tabularnewline(?![A-Za-z]))(?:\s*(\[[^\]]*\]))?/.exec(rest) : null;
      if (end) {
        endRow(end[1] ?? "");
        i += end[0].length;
        continue;
      }
      const name = /^\\([A-Za-z]+|[\s\S])/.exec(rest)?.[1] ?? "";
      if (name === "verb") throw new Unsupported("it uses \\verb");
      if (name === "begin") envs++;
      if (name === "end") envs--;
      cell += `\\${name}`;
      i += 1 + name.length;
      continue;
    }
    if (c === "{") depth++;
    if (c === "}") depth--;
    if (depth < 0) throw new Unsupported("its braces don't match");
    if (c === "&" && top) {
      cells.push(cell);
      cell = "";
    } else cell += c;
    i++;
  }
  if (depth !== 0 || envs !== 0) throw new Unsupported("its braces or environments don't match");
  if (!atStart()) endRow("");
  return { rows, foot: { rules, notes } };
}

/** A cell written as \multicolumn{n}{spec}{content}, or null. */
export function multicolumn(cell: string): { span: number; spec: string; content: string } | null {
  if (!/^\\multicolumn(?![A-Za-z])/.test(cell)) return null;
  const n = braced(cell, "\\multicolumn".length);
  const spec = n && braced(cell, n.end);
  const content = spec && braced(cell, spec.end);
  if (!n || !spec || !content || cell.slice(content.end).trim()) return null;
  const span = Number(n.text);
  return Number.isInteger(span) && span > 0 ? { span, spec: spec.text, content: content.text } : null;
}

/** A cell written as \multirow{n}{width}{content}, or null. */
export function multirow(cell: string): { rows: number; pos: string; width: string; content: string } | null {
  const m = /^\\multirow\s*(\[[^\]]*\])?(?=\s*\{)/.exec(cell);
  const n = m && braced(cell, m[0].length);
  const width = n && (/^\s*\*/.test(cell.slice(n.end)) ? { text: "*", end: cell.indexOf("*", n.end) + 1 } : braced(cell, n.end));
  const inside = width && braced(cell, width.end);
  if (!m || !n || !width || !inside || cell.slice(inside.end).trim()) return null;
  const rows = Number(n.text);
  return Number.isInteger(rows) && rows > 0 ? { rows, pos: m[1] ?? "", width: width.text, content: inside.text } : null;
}

/** Joined rows without the multirow package: the text moved down from the first row, taking no height. */
const RAISED = /\\smash\{\\raisebox\{-([\d.]+)\\normalbaselineskip\}(?=\{)/;

function readRaised(cell: string, stretch: number): string {
  const m = RAISED.exec(cell);
  const inside = m && braced(cell, m.index + m[0].length);
  if (!m || !inside || cell[inside.end] !== "}") return cell;
  return `${cell.slice(0, m.index)}\\multirow{${Math.round((2 * Number(m[1])) / stretch) + 1}}{*}{${inside.text}}${cell.slice(inside.end + 1)}`;
}

function writeRaised(cell: string, stretch: number): string {
  const at = cell.indexOf("\\multirow");
  if (at < 0) return cell;
  // It's the whole of the cell, or of a \multicolumn's or a group's content.
  const end = groupEnd(`{${cell.slice(at)}}`, 0) - 2;
  const tail = cell.slice(at).search(/\}*$/);
  for (const stop of [end, tail]) {
    const m = multirow(cell.slice(at, at + stop));
    if (m) return `${cell.slice(0, at)}\\smash{\\raisebox{-${Number((((m.rows - 1) / 2) * stretch).toFixed(3))}\\normalbaselineskip}{${m.content}}}${cell.slice(at + stop)}`;
  }
  return cell;
}

/** Row height as a factor: the table's own, else its float's. */
export function stretchOf(t: Pick<Table, "look" | "setup">): number {
  return Number(t.look.stretch || /.*\\arraystretch\}?\s*\{([\d.]+)\}/s.exec(t.setup)?.[1]) || 1;
}

export const spanOf = (cell: string) => multicolumn(cell)?.span ?? 1;

const lineAt = (source: string, index: number) => source.slice(0, index).split("\n").length;

/** Every table in a source, outermost only. */
export function findTables(source: string): Found[] {
  const plain = masked(source);
  const out: Found[] = [];
  const begin = /\\begin\s*\{(tabular\*?|tabularx)\}/g;
  for (let m = begin.exec(plain); m; m = begin.exec(plain)) {
    const env = m[1];
    const marks = new RegExp(`\\\\(begin|end)\\s*\\{${env.replace("*", "\\*")}\\}`, "g");
    marks.lastIndex = m.index;
    let depth = 0;
    let close: RegExpExecArray | null = null;
    for (let t = marks.exec(plain); t; t = marks.exec(plain)) {
      depth += t[1] === "begin" ? 1 : -1;
      if (depth === 0) {
        close = t;
        break;
      }
    }
    if (!close) continue; // never closed: the structure check reports that
    const to = close.index + close[0].length;
    begin.lastIndex = to;
    const at = { line: lineAt(source, m.index), endLine: lineAt(source, to) };
    try {
      out.push({ ...at, table: readTable(source, plain, env, m.index, m.index + m[0].length, close.index, to, at), problem: "" });
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      out.push({ ...at, table: null, problem: e.message });
    }
  }
  return out;
}

const BOXED = /\\(?:resizebox\*?|scalebox|adjustbox)\s*(?:\{[^{}]*\}|\[[^\]]*\]|\s)*\{\s*$|\\begin\s*\{adjustbox\}[^\n]*\s*$/;

function readTable(source: string, plain: string, env: string, from: number, args: number, bodyEnd: number, to: number, at: { line: number; endLine: number }): Table {
  let i = args;
  let width: string | null = null;
  if (env !== "tabular") {
    const w = braced(plain, i);
    if (!w) throw new Unsupported("its width couldn't be read");
    width = w.text;
    i = w.end;
  }
  let pos = "";
  if (plain[skipSpace(plain, i)] === "[") {
    const open = skipSpace(plain, i);
    const end = groupEnd(plain, open);
    pos = plain.slice(open, end);
    i = end;
  }
  const spec = braced(plain, i);
  if (!spec) throw new Unsupported("its column list couldn't be read");
  if (/#\d/.test(plain.slice(from, to))) throw new Unsupported("it's part of a command definition");
  const { columns, after, bars } = parseColumns(spec.text);
  const { rows, foot } = parseBody(source.slice(spec.end, bodyEnd));
  if (!rows.length) throw new Unsupported("it has no rows");
  rows.forEach((r, n) => {
    const width = r.cells.reduce((sum, c) => sum + spanOf(c), 0);
    if (width > columns.length) throw new Unsupported(`row ${n + 1} has ${width} cells, but the table has ${columns.length} column${columns.length === 1 ? "" : "s"}`);
  });
  // A group that was put around the table for its size or spacing belongs to it.
  const look: Look = { size: "", colsep: "", stretch: "" };
  const group = /(?:^|\n)[ \t]*(\{(?:\\(?:small|footnotesize)(?![A-Za-z])|\\setlength\{\\tabcolsep\}\{[\d.]+pt\}|\\renewcommand\{\\arraystretch\}\{[\d.]+\})+)\s*$/.exec(plain.slice(0, from));
  const shut = group && /^\s*\}/.exec(plain.slice(to));
  if (group && shut && !BOXED.test(`${plain.slice(0, group.index)}{`)) {
    from = group.index + group[0].indexOf("{");
    to += shut[0].length;
    look.size = /\\(small|footnotesize)/.exec(group[1])?.[1] ?? "";
    look.colsep = /tabcolsep\}\{([^}]*)/.exec(group[1])?.[1] ?? "";
    look.stretch = /arraystretch\}\{([^}]*)/.exec(group[1])?.[1] ?? "";
  }
  const float = floatAround(plain, from, to);
  const lead = plain.slice(float ? float.from : Math.max(0, from - 200), from);
  const lineStart = source.lastIndexOf("\n", from - 1) + 1;
  const prefix = source.slice(lineStart, from);
  const setup = float ? [...lead.matchAll(/\\(?:tiny|scriptsize|footnotesize|small|normalsize|large)(?![A-Za-z])|\\setlength\s*\{?\\tabcolsep\}?\s*\{[^}]*\}|\\renewcommand\s*\{?\\arraystretch\}?\s*\{[^}]*\}/g)].map((x) => x[0]).join("") : "";
  const own = /\\multirow(?![A-Za-z])/.test(plain.slice(from, to));
  const stretch = stretchOf({ look, setup });
  for (const r of rows) r.cells = r.cells.map((c) => readRaised(c, stretch));
  return {
    look, setup, multirow: own,
    env, from, to, ...at, pos, width, columns, after, bars, rows, foot, float,
    indent: /^\s*$/.test(prefix) ? prefix : /^\s*/.exec(prefix)![0],
    scaled: BOXED.test(lead),
  };
}

function floatAround(plain: string, from: number, to: number): Table["float"] {
  let open: { env: string; from: number } | null = null;
  for (const m of plain.slice(0, from).matchAll(/\\(begin|end)\s*\{(table\*?)\}/g)) {
    open = m[1] === "begin" ? { env: m[2], from: m.index } : null;
  }
  if (!open) return null;
  const end = new RegExp(`\\\\end\\s*\\{${open.env.replace("*", "\\*")}\\}`).exec(plain.slice(to));
  return end ? { ...open, to: to + end.index + end[0].length } : null;
}

// ---- What a cell says --------------------------------------------------

/** Text without the braces around all of it. */
export function unbraced(text: string): string {
  while (text.startsWith("{") && groupEnd(text, 0) === text.length) text = text.slice(1, -1).trim();
  return text;
}

/** A cell's content without the wrapping that changes only its layout. */
export function content(cell: string): string {
  let text = cell.replace(/\s+/g, " ").trim();
  for (let had = ""; had !== text; ) {
    had = text;
    text = unbraced((multicolumn(text) ?? multirow(text))?.content.trim() ?? text);
  }
  return text;
}

/** The text a cell prints, roughly, for measuring and for naming columns. */
export function plainText(cell: string): string {
  return content(cell)
    .replace(/\\(?:cite[a-z]*|ref|label)\s*(?:\[[^\]]*\])*\{[^}]*\}/g, "[1]")
    .replace(/\\[A-Za-z]+\*?\s*/g, "")
    .replace(/\\(.)/g, "$1")
    .replace(/[{}$~]/g, "")
    .trim();
}

/** The number in a cell: its value, digits after the point, and whether it's written plainly. */
export function numberIn(cell: string): { value: number; whole: number; decimals: number; negative: boolean; plain: boolean } | null {
  const raw = content(cell);
  const bare = content(raw.replace(/^\\(?:textbf|textit|emph|underline|mathbf)\s*(?=\{)/, "")).replace(/^\$(.*)\$$/, "$1").trim();
  const m = /^([-+]?)(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?\s*(?:\\?%)?$/.exec(bare);
  if (!m) return null;
  return {
    value: Number(`${m[1]}${m[2].replace(/,/g, "")}.${m[3] ?? "0"}`),
    whole: m[2].length,
    decimals: m[3]?.length ?? 0,
    negative: m[1] === "-",
    plain: /^-?(0|[1-9]\d*)(\.\d+)?$/.test(raw),
  };
}

const PLACEHOLDER = /^(-{0,3}|–|—|n\/?a|\\textendash|\\textemdash)$/i;

/** Rows at the top that name the columns. */
export function headerRows(t: Table): number {
  const n = t.rows.length;
  if (n < 2) return 0;
  const ruled = t.rows.findIndex((r, i) => i > 0 && r.rules.some((x) => x.kind === "full"));
  if (ruled > 0 && ruled <= 3) return ruled;
  // No rule under it: a first row that names things rather than giving numbers.
  return t.rows[0].cells.slice(1).some((c) => numberIn(c)) ? 0 : 1;
}

const hasMultirow = (t: Table) => t.rows.some((r) => r.cells.some((c) => /\\multirow(?![A-Za-z])/.test(c)));
export const hasRowCommands = (t: Table) => t.rows.some((r) => /^\\(rowcolor|rowfont)/.test(r.cells[0]));

// ---- Changing ----------------------------------------------------------

export const clone = (t: Table): Table => structuredClone(t);
export const rule = (text: string, kind: Rule["kind"] = "full"): Rule => ({ text, kind });

/** Whether the table already uses booktabs' style: no vertical lines, no \hline. */
export function isClean(t: Table): boolean {
  const all = [...t.rows.flatMap((r) => r.rules), ...t.foot.rules];
  return !t.bars && !all.some((r) => /^\\(hline|cline|Xhline|hhline)/.test(r.text)) && all.some((r) => /^\\toprule/.test(r.text)) &&
    !t.rows.some((r) => r.cells.some((c) => multicolumn(c)?.spec.includes("|")));
}

/** Text without its | signs, except inside braces such as !{\vrule}. */
export function withoutBars(text: string): string {
  let depth = 0;
  return [...text].filter((c) => {
    if (c === "{") depth++;
    if (c === "}") depth--;
    return c !== "|" || depth > 0;
  }).join("");
}

/** A \\cline as \\cmidrule, one for each joined header in the row above it, so the groups stand apart. */
function groupRules(r: Rule, above: Row | undefined): Rule[] {
  const m = /^\\cline\s*\{\s*(\d+)\s*-\s*(\d+)\s*\}/.exec(r.text);
  if (!m) return [r];
  const [from, to] = [Number(m[1]), Number(m[2])];
  const starts = new Set([from]);
  let at = 1;
  for (const cell of above?.cells ?? []) {
    const span = spanOf(cell);
    if (span > 1) for (const edge of [at, at + span]) if (edge > from && edge <= to) starts.add(edge);
    at += span;
  }
  const edges = [...starts].sort((a, b) => a - b);
  return edges.map((start, i) => rule(`\\cmidrule(lr){${start}-${(edges[i + 1] ?? to + 1) - 1}}`, "partial"));
}

/** Booktabs style: no vertical lines, and rules only at the top, under the header, between groups and at the bottom. */
export function clean(source: Table): Table {
  const t = clone(source);
  const head = headerRows(t);
  const n = t.rows.length;
  const between = t.rows.slice(head + 1).map((r) => r.rules);
  const all = (kind: Rule["kind"]) => between.every((rules) => rules.some((r) => r.kind === kind));
  // A line between every two rows is a grid, not grouping.
  // With joined rows, the grid's lines stop at them; the only lines to keep are around those.
  const edges = new Set<number>();
  t.rows.forEach((r, i) => {
    for (const c of r.cells) {
      const rows = multirow(unbraced(multicolumn(c)?.content.trim() ?? c))?.rows ?? 1;
      if (rows > 1 && i >= head) edges.add(i).add(i + rows);
    }
  });
  const ruled = edges.size > 0 && between.every((rules) => rules.some((r) => r.kind !== "space"));
  const grid = between.length > (t.bars ? 0 : 1) && (all("full") || all("partial") || ruled);
  const groups = !grid && between.some((rules) => rules.some((r) => r.kind === "full"));
  const spaces = (rules: Rule[]) => rules.filter((r) => r.kind === "space");
  const booktabs = (r: Rule) => /^\\cmidrule/.test(r.text);
  const partial = (rules: Rule[], above?: Row) => rules.filter((r) => r.kind === "partial").flatMap((r) => groupRules(r, above));
  const keepOr = (rules: Rule[], name: string) => rules.find((r) => r.text.startsWith(name)) ?? rule(name);
  t.rows.forEach((row, i) => {
    const had = row.rules;
    if (i === 0) row.rules = [keepOr(had, "\\toprule")];
    else if (i < head) row.rules = [...partial(had, t.rows[i - 1]), ...spaces(had)];
    else if (i === head) row.rules = [keepOr(had, "\\midrule"), ...spaces(had)];
    else if (grid && edges.has(i)) row.rules = [keepOr(had, "\\midrule"), ...spaces(had)];
    else if (grid) row.rules = [...had.filter(booktabs), ...spaces(had)];
    else if (had.some((r) => r.kind === "full")) row.rules = [keepOr(had, "\\midrule"), ...spaces(had)];
    else row.rules = [...(groups ? had.filter(booktabs) : partial(had)), ...spaces(had)];
    row.cells = row.cells.map((c) => {
      const m = multicolumn(c);
      return m?.spec.includes("|") ? `\\multicolumn{${m.span}}{${withoutBars(m.spec)}}{${m.content}}` : c;
    });
  });
  t.foot.rules = [...spaces(t.foot.rules), keepOr(t.foot.rules, "\\bottomrule")];
  t.rows[n - 1].gap = "";
  t.bars = false;
  for (const c of t.columns) c.before = withoutBars(c.before);
  t.after = withoutBars(t.after);
  return t;
}

/** Every row's cells by column; null where a \multicolumn covers more than one. */
function byColumn(t: Table): Array<Array<{ row: number; index: number; cell: string } | null>> {
  return t.columns.map((_, col) =>
    t.rows.map((r, row) => {
      let at = 0;
      for (let index = 0; index < r.cells.length; index++) {
        const span = spanOf(r.cells[index]);
        if (at === col) return span === 1 ? { row, index, cell: r.cells[index] } : null;
        at += span;
      }
      return null;
    }),
  );
}

/** Line numbers up: to the right when they have the same decimals, by the decimal point otherwise. */
export function alignNumbers(source: Table): Table {
  const t = clone(source);
  const head = headerRows(t);
  const columns = byColumn(t);
  t.columns.forEach((column, c) => {
    if (!/^[lcr]$/.test(column.type) || column.pre || column.post) return;
    const body = columns[c].slice(head).filter((x) => x !== null);
    const numbers = body.map((x) => numberIn(x.cell)).filter((x) => x !== null);
    const others = body.filter((x) => !numberIn(x.cell));
    if (numbers.length < 2 || !others.every((x) => PLACEHOLDER.test(content(x.cell)))) return;
    if (numbers.every((x) => x.decimals === numbers[0].decimals)) {
      column.type = "r";
      return;
    }
    // siunitx reads the numbers itself, so only plain ones, short enough that it won't group their digits.
    if (!numbers.every((x) => x.plain && x.whole <= 4 && x.decimals <= 4)) return;
    const whole = Math.max(...numbers.map((x) => x.whole));
    const decimals = Math.max(...numbers.map((x) => x.decimals));
    column.type = "S";
    column.args = `[table-format=${numbers.some((x) => x.negative) ? "-" : ""}${whole}.${decimals}]`;
    for (const x of columns[c]) {
      // Everything that isn't a number has to be protected from siunitx.
      if (!x || (x.row >= head && numberIn(x.cell) && !multirow(x.cell)) || !x.cell || multicolumn(x.cell)) continue;
      if (!(x.cell.startsWith("{") && groupEnd(x.cell, 0) === x.cell.length)) t.rows[x.row].cells[x.index] = `{${x.cell}}`;
    }
  });
  return t;
}

/** Why rows can't be sorted, or "" when they can. */
export function sortProblem(t: Table): string {
  if (hasMultirow(t)) return "Joined rows can't be sorted. Split them first.";
  if (hasRowCommands(t)) return "Rows with their own colours can't be sorted.";
  return t.rows.length - headerRows(t) < 2 ? "There's only one row to sort." : "";
}

/** Sort the body by a column, each group between rules on its own. Empty cells go last. */
export function sortRows(source: Table, col: number, descending: boolean): Table {
  if (sortProblem(source)) return source;
  const t = clone(source);
  const head = headerRows(t);
  const cells = byColumn(t)[col] ?? [];
  const rowsOf = t.rows.map((r, i) => ({ cells: r.cells, gap: r.gap, notes: r.notes, tail: r.tail, key: cells[i]?.cell ?? "" }));
  const compare = (a: string, b: string) => {
    const empty = Number(PLACEHOLDER.test(content(a))) - Number(PLACEHOLDER.test(content(b)));
    if (empty) return empty;
    const x = numberIn(a);
    const y = numberIn(b);
    const order = x && y ? x.value - y.value : x ? -1 : y ? 1 : plainText(a).localeCompare(plainText(b), undefined, { numeric: true });
    return descending ? -order : order;
  };
  for (let from = head; from < t.rows.length; ) {
    let to = from + 1;
    while (to < t.rows.length && !t.rows[to].rules.some((r) => r.kind !== "space")) to++;
    const sorted = rowsOf.slice(from, to).sort((a, b) => compare(a.key, b.key));
    sorted.forEach(({ key: _, ...row }, i) => Object.assign(t.rows[from + i], row));
    from = to;
  }
  return t;
}

// ---- Fitting -----------------------------------------------------------

export interface Fit {
  /** Columns whose text wraps to share the width that's left (tabularx). */
  wrap?: number[];
  /** Less space between columns. */
  tight?: boolean;
  size?: "small" | "footnotesize";
  /** Span both columns of the page. */
  wide?: boolean;
}

/** Text at least this long is worth wrapping. */
const LONG = 24;

/** Ways to make a table narrower, the gentlest first. */
export function fitChoices(t: Table, twoColumn: boolean): Fit[] {
  const out: Fit[] = [];
  const longest = byColumn(t).map((cells) => Math.max(0, ...cells.map((x) => (x ? plainText(x.cell).length : 0))));
  const wrap = t.env === "tabular" ? t.columns.flatMap((c, i) => (/^[lcr]$/.test(c.type) && !c.pre && !c.post && longest[i] >= LONG ? [i] : [])) : [];
  if (wrap.length) out.push({ wrap }, { wrap, size: "small" }, { wrap, tight: true, size: "small" });
  out.push({ tight: true }, { tight: true, size: "small" });
  const wide = twoColumn && t.float?.env === "table";
  if (wide) out.push({ wide }, ...(wrap.length ? [{ wide, wrap }] : []), { wide, tight: true, size: "small" });
  out.push({ tight: true, size: "footnotesize" });
  if (wide) out.push({ wide, tight: true, size: "footnotesize" });
  return out;
}

/** What a way of fitting does, in words. */
export function describeFit(fit: Fit): string {
  const parts: string[] = [];
  if (fit.wide) parts.push("spans both columns");
  if (fit.wrap) parts.push("wraps long text");
  if (fit.tight) parts.push("less space between columns");
  if (fit.size) parts.push(fit.size === "small" ? "slightly smaller text" : "smaller text");
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Whether the document is set in two columns, as far as its class says. */
export function isTwoColumn(main: string): boolean {
  const m = /\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/.exec(masked(main));
  const options = m?.[1] ?? "";
  const name = m?.[2].trim() ?? "";
  if (/\bonecolumn\b|\bpreprint\b/.test(options)) return false;
  return /\btwocolumn\b/.test(options) || (name === "IEEEtran" && !/\bdraftcls/.test(options)) ||
    (name === "acmart" && /\b(sigconf|sigplan|sigchi)\b/.test(options)) || (/^revtex/.test(name) && /\breprint\b/.test(options));
}

// ---- Writing -----------------------------------------------------------

const columnText = (t: Table) => {
  const cols = t.columns.map((c) => c.before + c.pre + c.type + c.args + c.post);
  const long = cols.some((c) => c.replace(/\|/g, "").length > 1);
  return (long ? cols.join(" ") : cols.join("")) + t.after;
};

/** Cells longer than this aren't padded, so one long cell doesn't push every row wide. */
const PAD = 24;

/** The table's LaTeX, with its cells lined up. */
export function write(source: Table, fit: Fit | null = null): string {
  const t = clone(source);
  if (!t.multirow) for (const r of t.rows) r.cells = r.cells.map((c) => writeRaised(c, stretchOf(t)));
  let env = t.env;
  let width = t.width;
  if (fit?.wrap?.length) {
    env = "tabularx";
    width = "\\linewidth";
    // Rows of several lines need some space between them to be told apart.
    if (isClean(t)) for (const row of t.rows.slice(headerRows(t) + 1)) if (!row.rules.length) row.rules.push(rule("\\addlinespace", "space"));
    for (const i of fit.wrap) t.columns[i] = { ...t.columns[i], pre: ">{\\raggedright\\arraybackslash}", type: "X", args: "" };
  }
  const pads = byColumn(t).map((cells) => Math.min(PAD, Math.max(0, ...cells.map((x) => (x && x.cell.length <= PAD ? x.cell.length : 0)))));
  const inner = `${t.indent}  `;
  const lines = [`\\begin{${env}}${width === null ? "" : `{${width}}`}${t.pos}{${columnText(t)}}`];
  for (const row of t.rows) {
    if (row.rules.length) lines.push(inner + row.rules.map((r) => r.text).join(" "));
    for (const note of row.notes) lines.push(inner + note);
    let at = 0;
    const cells = row.cells.map((c, i) => {
      const pad = spanOf(c) === 1 && i < row.cells.length - 1 ? pads[at] : 0;
      at += spanOf(c);
      return c.padEnd(pad);
    });
    lines.push(`${inner}${cells.join(" & ")} \\\\${row.gap}${row.tail ? ` ${row.tail}` : ""}`);
  }
  if (t.foot.rules.length) lines.push(inner + t.foot.rules.map((r) => r.text).join(" "));
  for (const note of t.foot.notes) lines.push(inner + note);
  lines.push(`${t.indent}\\end{${env}}`);
  const text = lines.join("\n");
  const size = fit?.size ?? t.look.size;
  const colsep = fit?.tight ? "4pt" : t.look.colsep;
  const setup = `${size ? `\\${size}` : ""}${colsep ? `\\setlength{\\tabcolsep}{${colsep}}` : ""}${t.look.stretch ? `\\renewcommand{\\arraystretch}{${t.look.stretch}}` : ""}`;
  // In a group, so the caption and the text after the table keep their size.
  return setup ? `{${setup}%\n${t.indent}${text}%\n${t.indent}}` : text;
}

/** Packages the written table needs. */
export function packagesFor(text: string): string[] {
  const out: string[] = [];
  if (/\\(toprule|midrule|bottomrule|cmidrule|addlinespace)(?![A-Za-z])/.test(text)) out.push("booktabs");
  if (/\\begin\{tabularx\}/.test(text)) out.push("tabularx");
  else if (/>\{/.test(text)) out.push("array");
  if (/S\[table-format=/.test(text)) out.push("siunitx");
  if (/\\multirow(?![A-Za-z])/.test(text)) out.push("multirow");
  return out;
}

/** The source with the table replaced, and its float widened when asked. */
export function replaceTable(source: string, t: Table, text: string, wide = false): string {
  let out = source.slice(0, t.from) + text + source.slice(t.to);
  if (wide && t.float?.env === "table") {
    const end = t.float.to + text.length - (t.to - t.from);
    out = out.slice(0, end).replace(/\\end\s*\{table\}$/, "\\end{table*}") + out.slice(end);
    out = out.slice(0, t.float.from) + out.slice(t.float.from).replace(/^\\begin\s*\{table\}/, "\\begin{table*}");
  }
  return out;
}
