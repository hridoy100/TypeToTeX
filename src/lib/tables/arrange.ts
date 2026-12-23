/**
 * Rearranging a table: swapping, moving, joining and splitting, numbering rows, and its lines,
 * alignment and spacing. Works on a grid of cells that knows which rows and columns each one
 * covers, so joined cells move as one.
 */
import {
  alignNumbers, clean, clone, content, findTables, hasRowCommands, headerRows, isClean, multicolumn, multirow, numberIn, plainText, rule,
  sortRows, unbraced, withoutBars, type Column, type Row, type Rule, type Table,
} from "./table";

export interface Cell {
  row: number;
  col: number;
  rows: number;
  cols: number;
  /** What's in it, without \multicolumn and \multirow. */
  text: string;
  /** Its own alignment, from \multicolumn. */
  spec: string | null;
  /** \multirow's position and width. */
  pos: string;
  width: string;
}

export interface Grid {
  cells: Cell[];
  rows: number;
  cols: number;
  /** Why its joined cells can't be followed, or "". */
  problem: string;
}

export interface Area {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export function gridOf(t: Table): Grid {
  const cells: Cell[] = [];
  let problem = "";
  const covered = new Set<string>();
  t.rows.forEach((r, row) => {
    let col = 0;
    for (let c = 0; c < t.columns.length; c++) {
      if (col >= t.columns.length) break;
      const raw = r.cells[c] ?? "";
      const across = multicolumn(raw);
      const inner = across ? across.content.trim() : raw;
      const down = multirow(unbraced(inner));
      if (!down && /\\multirow(?![A-Za-z])/.test(inner)) problem = "It uses \\multirow in a way that can't be followed.";
      const cell: Cell = { row, col, rows: down?.rows ?? 1, cols: across?.span ?? 1, text: (down?.content ?? inner).trim(), spec: across?.spec ?? null, pos: down?.pos ?? "", width: down?.width ?? "*" };
      col += cell.cols;
      const under = Array.from({ length: cell.cols }, (_, i) => covered.has(`${row}:${cell.col + i}`));
      if (under.some(Boolean)) {
        if (content(cell.text) || under.includes(false)) problem = "It has text under a joined cell.";
        continue;
      }
      if (cell.row + cell.rows > t.rows.length) problem = "A joined cell goes past the last row.";
      for (let i = 1; i < cell.rows; i++) for (let j = 0; j < cell.cols; j++) covered.add(`${row + i}:${cell.col + j}`);
      cells.push(cell);
    }
  });
  return { cells, rows: t.rows.length, cols: t.columns.length, problem };
}

const bars = (text: string) => text.replace(/[^|]/g, "");

/** The \multicolumn alignment for these columns, with the vertical lines beside them. */
function specFor(t: Table, from: number, to: number, align = "c"): string {
  return `${from === 0 ? bars(t.columns[0].before) : ""}${align}${bars(t.columns[to + 1]?.before ?? t.after)}`;
}

/** The table with these cells in place of its own. */
function withCells(t: Table, cells: Cell[]): Table {
  const rows = t.rows.map((r, row): Row => {
    const out: string[] = [];
    for (let col = 0; col < t.columns.length; ) {
      const cell = cells.find((c) => c.row <= row && row < c.row + c.rows && c.col <= col && col < c.col + c.cols);
      const cols = cell?.cols ?? 1;
      let text = cell?.row === row ? cell.text : "";
      if (cell && cell.row === row && cell.rows > 1) text = `\\multirow${cell.pos}{${cell.rows}}{${cell.width}}{${unbraced(text)}}`;
      out.push(cell && (cols > 1 || (cell.spec !== null && cell.row === row)) ? `\\multicolumn{${cols}}{${cell.spec ?? specFor(t, col, col + cols - 1)}}{${text}}` : text);
      col += cols;
    }
    return { ...r, cells: out };
  });
  return { ...t, rows };
}

// ---- Rules -------------------------------------------------------------

/** A partial rule over other columns: `to` gives each column's new place, or null to leave it out. */
function mapRule(r: Rule, to: (col: number) => number | null): Rule[] {
  const m = /^(\\cline|\\cmidrule\s*(?:\[[^\]]*\])?\s*(?:\([^)]*\))?)\s*\{\s*(\d+)\s*-\s*(\d+)\s*\}/.exec(r.text);
  if (r.kind !== "partial" || !m) return [r];
  const cols: number[] = [];
  for (let c = Number(m[2]) - 1; c < Number(m[3]); c++) {
    const at = to(c);
    if (at !== null) cols.push(at);
  }
  return runs(cols).map(([a, b]) => rule(`${m[1]}{${a + 1}-${b + 1}}`, "partial"));
}

/** Columns as stretches without gaps. */
function runs(cols: number[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const c of [...cols].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && last[1] + 1 === c) last[1] = c;
    else out.push([c, c]);
  }
  return out;
}

/** Columns where a joined cell goes through the line above a row. */
function through(cells: Cell[], row: number): Set<number> {
  return new Set(cells.filter((c) => c.row < row && row < c.row + c.rows).flatMap((c) => Array.from({ length: c.cols }, (_, i) => c.col + i)));
}

/** A line above a row, with gaps where joined cells go through it. */
function lineAbove(cells: Cell[], cols: number, row: number, booktabs: boolean): Rule[] {
  const gaps = through(cells, row);
  if (!gaps.size) return [rule(booktabs ? "\\midrule" : "\\hline")];
  return runs(Array.from({ length: cols }, (_, c) => c).filter((c) => !gaps.has(c))).map(([a, b]) => rule(`${booktabs ? "\\cmidrule" : "\\cline"}{${a + 1}-${b + 1}}`, "partial"));
}

/** Rules that went through newly joined cells, cut where they do. */
function cutRules(t: Table, cells: Cell[]): Table {
  return {
    ...t,
    rows: t.rows.map((r, row) => {
      const gaps = through(cells, row);
      if (!gaps.size) return r;
      const rules = r.rules.flatMap((x) => (x.kind === "full" ? lineAbove(cells, t.columns.length, row, !/^\\(hline|Xhline|hhline)/.test(x.text)) : mapRule(x, (c) => (gaps.has(c) ? null : c))));
      return { ...r, rules };
    }),
  };
}

// ---- Swapping ----------------------------------------------------------

/** The most columns a swapped table may have. */
const MAX_COLUMNS = 20;

/** Why rows and columns can't be swapped, or "" when they can. */
export function swapProblem(t: Table): string {
  if (hasRowCommands(t)) return "Rows with their own colours can't be swapped.";
  const { problem } = gridOf(t);
  if (problem) return problem;
  return t.rows.length > MAX_COLUMNS ? `It would have ${t.rows.length} columns.` : "";
}

/** Rows become columns. The first column becomes the header, and joined cells turn with the rest. */
export function swap(source: Table): Table {
  if (swapProblem(source)) return source;
  const t = clone(source);
  const booktabs = isClean(t);
  const line = (name: string) => (booktabs ? rule(name) : rule("\\hline"));
  const head = Math.max(1, headerRows(t));
  const cells = gridOf(t).cells.map((c): Cell => ({ row: c.col, col: c.row, rows: c.cols, cols: c.rows, text: unbraced(c.text), spec: null, pos: "", width: "*" }));
  const columns = t.rows.map((_, i): Column => ({ before: "", pre: "", type: i < head ? "l" : "c", args: "", post: "" }));
  // The header ends at the first line that no joined cell goes through, once each title has a column of its own.
  let under = 1;
  while (under < Math.min(3, t.columns.length - 1) && (through(cells, under).size || cells.some((c) => c.row === under - 1 && c.cols > 1 && content(c.text)))) under++;
  const rows = t.columns.map((_, c): Row => ({ cells: [], gap: "", rules: c === 0 ? [line("\\toprule")] : c === under ? [line("\\midrule")] : [], notes: [], tail: "" }));
  // Comments have no row to stay with, so they go under the table's last row.
  const notes = [...t.rows.flatMap((r) => [...r.notes, r.tail]), ...t.foot.notes].filter(Boolean);
  return withCells({ ...t, env: "tabular", width: null, columns, after: "", bars: false, rows, foot: { rules: [line("\\bottomrule")], notes } }, cells);
}

// ---- Moving, joining and splitting -------------------------------------

export type Edit = { table: Table; area: Area; /** Repeated text that joining wrote only once. */ dropped: string[]; problem: "" } | { table: null; problem: string };

const no = (problem: string): Edit => ({ table: null, problem });

/** An area grown until it cuts through no joined cell. */
export function wholeArea(g: Grid, a: Area): Area {
  let { r1, c1, r2, c2 } = { r1: Math.min(a.r1, a.r2), c1: Math.min(a.c1, a.c2), r2: Math.max(a.r1, a.r2), c2: Math.max(a.c1, a.c2) };
  for (let grown = true; grown; ) {
    grown = false;
    for (const c of g.cells) {
      const [bottom, right] = [c.row + c.rows - 1, c.col + c.cols - 1];
      if (c.row > r2 || bottom < r1 || c.col > c2 || right < c1) continue;
      if (c.row >= r1 && bottom <= r2 && c.col >= c1 && right <= c2) continue;
      [r1, c1, r2, c2] = [Math.min(r1, c.row), Math.min(c1, c.col), Math.max(r2, bottom), Math.max(c2, right)];
      grown = true;
    }
  }
  return { r1, c1, r2, c2 };
}

/**
 * Move the area's rows or columns one place. Rows or columns that a joined cell holds together
 * move together, and pass others that are held together in one step.
 */
export function move(t: Table, area: Area, by: "rows" | "columns", dir: 1 | -1): Edit {
  const g = gridOf(t);
  if (g.problem) return no(g.problem);
  if (by === "columns" && hasRowCommands(t)) return no("Columns of a table with coloured rows can't be moved.");
  const head = headerRows(t);
  const [low, high] = by === "rows" ? [head, g.rows - 1] : [0, g.cols - 1];
  let a: [number, number] = by === "rows" ? [area.r1, area.r2] : [area.c1, area.c2];
  if (a[0] < low) return no("The header stays at the top.");
  const next = (): [number, number] => (dir > 0 ? [a[1] + 1, a[1] + 1] : [a[0] - 1, a[0] - 1]);
  let b = next();
  for (let grown = true; grown; ) {
    grown = false;
    if (b[0] < low || b[1] > high) return no(by === "rows" ? `It's already the ${dir > 0 ? "last" : "first"} row.` : `It's already the ${dir > 0 ? "last" : "first"} column.`);
    for (const c of g.cells) {
      const s: [number, number] = by === "rows" ? [c.row, c.row + c.rows - 1] : [c.col, c.col + c.cols - 1];
      const holds = (x: [number, number]) => s[0] <= x[0] && x[1] <= s[1];
      const cuts = (x: [number, number]) => s[0] <= x[1] && x[0] <= s[1] && !(x[0] <= s[0] && s[1] <= x[1]);
      if (holds(a) && holds(b)) continue;
      if (cuts(a)) {
        a = [Math.min(a[0], s[0]), Math.max(a[1], s[1])];
        b = next();
        grown = true;
        break;
      }
      if (cuts(b)) {
        b = [Math.min(b[0], s[0]), Math.max(b[1], s[1])];
        grown = true;
        break;
      }
    }
  }
  const [sizeA, sizeB] = [a[1] - a[0] + 1, b[1] - b[0] + 1];
  const to = (i: number) => (i >= a[0] && i <= a[1] ? i + dir * sizeB : i >= b[0] && i <= b[1] ? i - dir * sizeA : i);
  const out = clone(t);
  const moved: [number, number] = [to(a[0]), to(a[1])];
  if (by === "rows") {
    out.rows = [];
    t.rows.forEach((r, i) => (out.rows[to(i)] = structuredClone(r)));
    // The lines above the two stay where they are.
    const [first, second] = a[0] < b[0] ? [a[0], b[0]] : [b[0], a[0]];
    out.rows[to(second)].rules = structuredClone(t.rows[first].rules);
    out.rows[to(first)].rules = structuredClone(t.rows[second].rules);
    const cells = g.cells.map((c) => (c.row >= a[0] && c.row <= a[1]) || (c.row >= b[0] && c.row <= b[1]) ? { ...c, row: to(c.row) } : c);
    return { table: withCells(out, cells), area: { ...area, r1: moved[0], r2: moved[1] }, dropped: [], problem: "" };
  }
  // Vertical lines and spacing between columns stay too.
  t.columns.forEach((c, i) => (out.columns[to(i)] = { ...c, before: t.columns[to(i)].before }));
  for (const r of out.rows) r.rules = r.rules.flatMap((x) => mapRule(x, to));
  const cells = g.cells.map((c) => {
    const within = (x: [number, number]) => c.col >= x[0] && c.col + c.cols - 1 <= x[1];
    return within(a) || within(b) ? { ...c, col: to(c.col) } : c;
  });
  return { table: withCells(out, cells), area: { ...area, c1: moved[0], c2: moved[1] }, dropped: [], problem: "" };
}

/** Join the area's cells into one. Different texts go one after another; repeated text is written once. */
export function join(t: Table, chosen: Area): Edit {
  const g = gridOf(t);
  if (g.problem) return no(g.problem);
  const area = wholeArea(g, chosen);
  const inside = g.cells.filter((c) => c.row >= area.r1 && c.row <= area.r2 && c.col >= area.c1 && c.col <= area.c2);
  if (inside.length < 2) return no("Choose two or more cells to join.");
  const head = headerRows(t);
  if (area.r1 < head && area.r2 >= head) return no("A header cell can't be joined with a row under it.");
  if (hasRowCommands(t) && area.c1 === 0) return no("The first cells of coloured rows can't be joined.");
  const texts: string[] = [];
  const dropped: string[] = [];
  for (const c of inside) {
    const text = content(c.text);
    if (!text) continue;
    if (texts.includes(text)) dropped.push(text);
    else texts.push(text);
  }
  const cols = area.c2 - area.c1 + 1;
  // siunitx columns need braces around what isn't a plain number.
  const text = cols === 1 && t.columns[area.c1].type === "S" ? `{${texts.join(" ")}}` : texts.join(" ");
  const cell: Cell = { row: area.r1, col: area.c1, rows: area.r2 - area.r1 + 1, cols, text, spec: cols > 1 ? specFor(t, area.c1, area.c2) : null, pos: "", width: "*" };
  const cells = [...g.cells.filter((c) => !inside.includes(c)), cell];
  return { table: cutRules(withCells(clone(t), cells), cells), area, dropped, problem: "" };
}

/** Split the area's joined cells. The text stays in the first cell of each. */
export function split(t: Table, chosen: Area): Edit {
  const g = gridOf(t);
  if (g.problem) return no(g.problem);
  const area = wholeArea(g, chosen);
  const joined = g.cells.filter((c) => c.row >= area.r1 && c.row <= area.r2 && c.col >= area.c1 && c.col <= area.c2 && c.rows * c.cols > 1);
  if (!joined.length) return no("There's no joined cell here.");
  const cells = g.cells.map((c) => (joined.includes(c) ? { ...c, rows: 1, cols: 1, spec: null } : c));
  return { table: withCells(clone(t), cells), area, dropped: [], problem: "" };
}

/** Whether `after` has every word of `before`, apart from the repeats that joining dropped. */
export function sameWords(before: Table, after: Table, dropped: string[]): boolean {
  const words = (texts: string[]) => texts.flatMap((x) => x.split(/\s+/)).filter(Boolean).sort().join("\n");
  const texts = (t: Table) => t.rows.flatMap((r) => r.cells.map(content));
  return words(texts(before)) === words([...texts(after), ...dropped]);
}

// ---- Numbering rows ----------------------------------------------------

/** Why rows can't be numbered, or "" when they can. */
export function numberProblem(t: Table): string {
  if (hasRowCommands(t)) return "Coloured rows can't be numbered.";
  const { problem, cells } = gridOf(t);
  if (problem) return problem;
  const head = headerRows(t);
  const first = cells.filter((c) => c.col === 0);
  if (first.some((c) => c.row < head && /^(#|no\.?|nr\.?|s\.? ?no\.?|sl\.?( ?no\.?)?)$/i.test(plainText(c.text)))) return "Already numbered.";
  const body = first.filter((c) => c.row >= head && c.cols === 1);
  return body.length > 1 && body.every((c, i) => numberIn(c.text)?.value === i + 1) ? "Already numbered." : "";
}

/** The rows under the header numbered in a new first column. A title across the whole table gets no number. */
export function numberRows(source: Table): Table {
  if (numberProblem(source)) return source;
  const t = clone(source);
  const g = gridOf(t);
  const head = headerRows(t);
  t.columns.unshift({ before: t.columns[0].before, pre: "", type: "r", args: "", post: "" });
  t.columns[1].before = t.bars ? "|" : "";
  for (const r of t.rows) r.rules = r.rules.flatMap((x) => mapRule(x, (c) => c + 1));
  // Take a line that ran under the whole old table to the new column too.
  const cells: Cell[] = g.cells.map((c) => ({ ...c, col: c.col + 1, spec: c.spec !== null && c.col === 0 ? c.spec.replace(/^\|+/, "") : c.spec }));
  let n = 0;
  t.rows.forEach((_, row) => {
    const title = g.cells.some((c) => c.row === row && c.cols === g.cols && g.cols > 1);
    const text = row < head ? (row === head - 1 ? "\\#" : "") : title ? "" : String(++n);
    cells.push({ row, col: 0, rows: 1, cols: 1, text, spec: null, pos: "", width: "*" });
  });
  return withCells(t, cells);
}

// ---- Lines, alignment and spacing --------------------------------------

export interface Options {
  /** Horizontal lines: as they are, booktabs' few, under every row, or none. */
  across: "keep" | "few" | "all" | "none";
  /** Vertical lines: as they are, none, between columns, or around the table too. */
  down: "keep" | "none" | "between" | "all";
  titles: "keep" | "center";
  cells: "keep" | "numbers" | "center" | "left";
  space: "keep" | "compact" | "roomy";
  number: boolean;
  sort: { column: number; descending: boolean } | null;
}

/** Vertical lines and booktabs rules leave gaps, so with both, the rules become plain lines. */
function plainRules(rules: Rule[]): Rule[] {
  return rules.filter((r) => !/^\\addlinespace/.test(r.text)).map((r) =>
    /^\\(top|mid|bottom)rule/.test(r.text) ? rule("\\hline") : rule(r.text.replace(/^\\cmidrule\s*(\[[^\]]*\])?\s*(\([^)]*\))?/, "\\cline"), r.kind));
}

function setBars(t: Table, down: "none" | "between" | "all"): Table {
  const last = t.columns.length - 1;
  const bar = (edge: boolean) => (down === "all" || (down === "between" && !edge) ? "|" : "");
  t.columns.forEach((c, i) => (c.before = withoutBars(c.before) + bar(i === 0)));
  t.after = bar(true) + withoutBars(t.after);
  t.bars = down !== "none";
  for (const r of t.rows) {
    let at = 0;
    r.cells = r.cells.map((cell) => {
      const m = multicolumn(cell);
      const from = at;
      at += m?.span ?? 1;
      return m ? `\\multicolumn{${m.span}}{${from === 0 ? bar(true) : ""}${withoutBars(m.spec)}${bar(at - 1 === last)}}{${m.content}}` : cell;
    });
  }
  return t;
}

function setLines(source: Table, o: Options): Table {
  let t = clone(source);
  if (o.down !== "keep") t = setBars(t, o.down);
  if (o.across === "all") {
    const { cells } = gridOf(t);
    const head = headerRows(t);
    t.rows.forEach((r, i) => {
      // Between two rows of titles, only the lines that were there: the others would cut a title from its column.
      const own = i < head ? plainRules(r.rules.filter((x) => x.kind === "partial")) : [];
      r.rules = i === 0 ? [rule("\\hline")] : own.length ? own : lineAbove(cells, t.columns.length, i, false);
    });
    t.foot.rules = [rule("\\hline")];
  } else if (o.across === "none") {
    for (const r of [...t.rows, t.foot]) r.rules = r.rules.filter((x) => x.kind === "space");
  } else if (t.bars && (o.across === "few" || o.down !== "keep")) {
    for (const r of [...t.rows, t.foot]) r.rules = plainRules(r.rules);
  }
  return t;
}

function setAlignment(source: Table, o: Options): Table {
  let t = o.cells === "numbers" ? alignNumbers(source) : clone(source);
  if (o.cells === "center" || o.cells === "left") {
    const command = o.cells === "center" ? "\\centering" : "\\raggedright";
    for (const c of t.columns) {
      if (/^[lcrS]$/.test(c.type)) [c.type, c.args] = [o.cells === "center" ? "c" : "l", ""];
      else if (/^[pmbX]$/.test(c.type)) c.pre = `>{${command}\\arraybackslash}${c.pre.replace(/>\{\\(centering|raggedright|raggedleft)\\arraybackslash\}/g, "")}`;
    }
  }
  if (o.titles === "center") {
    const g = gridOf(t);
    const head = headerRows(t);
    if (!g.problem && !hasRowCommands(t)) {
      t = withCells(t, g.cells.map((c) => {
        // siunitx centres what's in braces itself.
        if (c.row >= head || (c.cols === 1 && /^[cS]$/.test(t.columns[c.col].type) && c.spec === null) || !content(c.text)) return c;
        return { ...c, spec: specFor(t, c.col, c.col + c.cols - 1) };
      }));
    }
  }
  return t;
}

/** The rows in the order they'd be sorted in; `lines` as they'll be decides what's a group. */
export function sorted(t: Table, o: Pick<Options, "across" | "sort">): Table {
  if (!o.sort) return t;
  // Cleaning drops a grid's lines first, so its rows sort as one group.
  return sortRows(o.across === "keep" ? t : fewLines(t), o.sort.column, o.sort.descending);
}

/** Cleaned, but with the vertical lines it had. */
function fewLines(t: Table): Table {
  const out = clean(t);
  return { ...out, columns: structuredClone(t.columns), after: t.after, bars: t.bars, rows: out.rows.map((r, i) => ({ ...r, cells: [...t.rows[i].cells] })) };
}

/** The table with the chosen changes made, before fitting. */
export function change(t: Table, o: Options): Table {
  let out = o.across === "keep" ? clone(t) : fewLines(t);
  if (o.sort) out = sortRows(out, o.sort.column, o.sort.descending);
  if (o.number) out = numberRows(out);
  out = setLines(setAlignment(out, o), o);
  if (o.space !== "keep") out.look = { ...out.look, colsep: o.space === "compact" ? "4pt" : "8pt", stretch: o.space === "compact" ? "0.9" : "1.3" };
  return out;
}

/**
 * Whether the rewritten table still says exactly what the original did: every cell in its
 * place, or for sorted tables the same rows in another order.
 */
export function sameData(before: Table, text: string, o: Pick<Options, "sort" | "number">): boolean {
  const after = findTables(text)[0]?.table;
  if (!after || after.rows.length !== before.rows.length) return false;
  const notes = (t: Table) => [...t.rows.flatMap((r) => [...r.notes, r.tail]), ...t.foot.notes].filter(Boolean).sort().join("\n");
  if (notes(before) !== notes(after)) return false;
  const [a, b] = [gridOf(before), gridOf(after)];
  const added = o.number && !numberProblem(before) ? 1 : 0;
  if (a.cols + added !== b.cols || a.problem !== b.problem) return false;
  const rows = (g: Grid, skip: number) => Array.from({ length: g.rows }, (_, row) =>
    g.cells.filter((c) => c.row === row && c.col >= skip && (content(c.text) || c.rows * c.cols > 1))
      .map((c) => `${c.col - skip}:${c.rows}:${c.cols}:${content(c.text)}`).join("\u0000"));
  const x = rows(a, 0);
  const y = rows(b, added);
  if (o.sort) {
    x.sort();
    y.sort();
  }
  return x.every((r, i) => r === y[i]);
}
