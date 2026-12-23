// Turning what a vision model read in a picture into LaTeX. Tables are asked for as HTML,
// which can say that cells are joined; the LaTeX is then written here, so a slip of the
// model's can put a wrong word in a cell but not break the document.
import { change, gridOf } from "../tables/arrange";
import { findTables, write } from "../tables/table";

export const TABLE_SYSTEM = `You copy tables from pictures exactly.
Reply with one HTML <table> and nothing else. Use <tr>, <th> for titles and <td> for the other cells, with colspan and rowspan where a cell is joined across columns or rows.
Copy every word, number, sign and unit as it is printed: don't round, correct, translate or leave anything out. An empty cell is <td></td>. Put bold text in <b>. Write formulas in LaTeX between $ signs.`;
export const TABLE_USER = "Copy the table in this picture.";

export const EQUATION_SYSTEM = `You copy formulas from pictures as LaTeX.
Reply with the LaTeX of the formula and nothing else: no $ signs, no explanation, no equation number.
Copy every symbol, index, exponent and bracket exactly as it is printed. Don't simplify or complete anything. For several lines, use \\begin{aligned} with & before the relation and \\\\ between lines.`;
export const EQUATION_USER = "Copy the formula in this picture.";

export interface Cell {
  row: number;
  col: number;
  rows: number;
  cols: number;
  /** As LaTeX. */
  text: string;
}

export interface Reading {
  rows: number;
  cols: number;
  /** Rows of titles at the top. */
  head: number;
  cells: Cell[];
  /** Signs that something was missed, for the person checking it. */
  notes: string[];
}

// ---- Text ---------------------------------------------------------------

const SYMBOLS: Record<string, string> = {
  "±": "\\pm", "∓": "\\mp", "×": "\\times", "÷": "\\div", "·": "\\cdot", "−": "-", "≤": "\\leq", "≥": "\\geq", "≈": "\\approx", "≠": "\\neq", "∼": "\\sim",
  "→": "\\rightarrow", "←": "\\leftarrow", "↑": "\\uparrow", "↓": "\\downarrow", "↔": "\\leftrightarrow", "∞": "\\infty", "∈": "\\in", "√": "\\surd", "∑": "\\sum", "∆": "\\Delta", "°": "^\\circ",
  "✓": "\\checkmark", "✔": "\\checkmark", "✗": "\\times", "✘": "\\times", "<": "<", ">": ">",
  "α": "\\alpha", "β": "\\beta", "γ": "\\gamma", "δ": "\\delta", "ε": "\\epsilon", "η": "\\eta", "θ": "\\theta", "κ": "\\kappa", "λ": "\\lambda", "μ": "\\mu", "µ": "\\mu", "π": "\\pi", "ρ": "\\rho", "σ": "\\sigma", "τ": "\\tau", "φ": "\\phi", "χ": "\\chi", "ψ": "\\psi", "ω": "\\omega",
  "Γ": "\\Gamma", "Δ": "\\Delta", "Θ": "\\Theta", "Λ": "\\Lambda", "Σ": "\\Sigma", "Φ": "\\Phi", "Ψ": "\\Psi", "Ω": "\\Omega",
};
const SYMBOL = new RegExp(`[${Object.keys(SYMBOLS).join("")}]`, "g");
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", minus: "−", plusmn: "±", times: "×", ndash: "–", mdash: "—", le: "≤", ge: "≥", rarr: "→", uarr: "↑", darr: "↓", alpha: "α", beta: "β", mu: "μ", sigma: "σ" };
const TAGS: Record<string, string> = { b: "\\textbf{", strong: "\\textbf{", i: "\\textit{", em: "\\textit{", u: "\\underline{", sup: "\\textsuperscript{", sub: "\\textsubscript{" };
// Private-use characters stand for formatting while the text around it is escaped.
const OPEN = Object.keys(TAGS);
const mark = (i: number) => String.fromCharCode(0xe000 + i);
const CLOSE = "\ue0ff";

/** Plain text, escaped for LaTeX; commands the model already wrote are kept. */
function escapeText(text: string): string {
  if (!/\\[A-Za-z]/.test(text)) text = text.replace(/(?<!\\)[{}]/g, "\\$&");
  return text
    .replace(/(?<!\\)[&%#_$]/g, "\\$&")
    .replace(/(^|[^\\])\^/g, "$1\\^{}")
    .replace(/–/g, "--").replace(/—/g, "---")
    .replace(SYMBOL, (c) => `$${SYMBOLS[c]}$`)
    // "−0.5" is one number, not a minus sign and a number.
    .replace(/\$-\$\s*(\d+(?:[.,]\d+)*)/g, "$$-$1$$");
}

/** What a cell says, from HTML or Markdown to LaTeX. */
export function cellText(html: string): string {
  let text = html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<(\/?)([a-z]+)\b[^>]*>/gi, (_, end: string, name: string) => {
      const i = OPEN.indexOf(name.toLowerCase());
      return i < 0 ? "" : end ? CLOSE : mark(i);
    })
    .replace(/\*\*([^*]+)\*\*/g, `${mark(0)}$1${CLOSE}`)
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name] ?? whole)
    .replace(/\\\(([\s\S]*?)\\\)/g, "$$$1$$")
    .replace(/\s+/g, " ")
    .trim();
  // Math stays as written. "$5 and $6" isn't math: that has commands, indices, or no spaces.
  text = text.split(/(\$[^$]+\$)/).map((part, i) => (i % 2 && (/[\\^_=]/.test(part) || !/\s/.test(part)) ? part : escapeText(part))).join("");
  let open = 0;
  text = text.replace(/[\ue000-\ue0ff]/g, (c) => {
    if (c !== CLOSE) return (open++, TAGS[OPEN[c.charCodeAt(0) - 0xe000]]);
    return open > 0 ? (open--, "}") : "";
  });
  return text + "}".repeat(open);
}

// ---- Tables -------------------------------------------------------------

interface Raw { text: string; rows: number; cols: number; title: boolean }

/** Give each cell its place, moving past cells joined from above, as a browser does. */
function layOut(raw: Raw[][], notes: string[], cut: boolean): Reading | null {
  raw = raw.filter((r) => r.length);
  if (!raw.length) return null;
  let taken: boolean[][] = raw.map(() => []);
  const cells: Cell[] = [];
  raw.forEach((line, row) => {
    let col = 0;
    for (const c of line) {
      while (taken[row][col]) col++;
      const rows = Math.min(c.rows, raw.length - row);
      for (let r = row; r < row + rows; r++) for (let k = col; k < col + c.cols; k++) taken[r][k] = true;
      cells.push({ row, col, rows, cols: c.cols, text: c.text });
      col += c.cols;
    }
  });
  // A column that every row only passes through, because the cell before it is marked as joined
  // in all of them, isn't there in the picture.
  const width = Math.max(...taken.map((t) => t.length));
  const real = Array.from({ length: width }, (_, k) => cells.some((c) => c.col === k) || taken.some((t) => !t[k]));
  if (real.includes(false)) {
    const place = (k: number) => real.slice(0, k).filter(Boolean).length;
    for (const c of cells) [c.col, c.cols] = [place(c.col), place(c.col + c.cols) - place(c.col)];
    taken = taken.map((t) => Array.from({ length: width }, (_, k) => !!t[k]).filter((_, k) => real[k]));
  }
  const cols = Math.max(...taken.map((t) => t.length));
  const short = taken.flatMap((t, i) => (Array.from({ length: cols }, (_, k) => t[k]).some((x) => !x) ? [i + 1] : []));
  if (short.length) notes.push(`Row ${short.slice(0, 4).join(", ")}${short.length > 4 ? "…" : ""} came out shorter than the others: check that its values are under the right titles.`);
  if (cut) notes.push("The model stopped before the end of the table: check the last rows.");
  for (let row = 0; row < raw.length; row++) for (let col = 0; col < cols; col++) if (!taken[row][col]) cells.push({ row, col, rows: 1, cols: 1, text: "" });
  let head = raw.findIndex((line) => !line.every((c) => c.title || !c.text));
  if (head < 0) head = 1;
  // Titles not marked as such: a first row without numbers.
  if (head === 0 && raw.length > 1 && !raw[0].slice(1).some((c) => /^[^A-Za-z]*\d[^A-Za-z]*$/.test(c.text))) head = 1;
  // A cell joined down from the titles belongs to them whole.
  for (const c of cells) if (c.row < head) head = Math.max(head, c.row + c.rows);
  cells.sort((a, b) => a.row - b.row || a.col - b.col);
  return { rows: raw.length, cols, head: raw.length > 1 ? Math.min(head, 3, raw.length - 1) : 0, cells, notes };
}

const span = (attributes: string, name: string) => Math.min(30, Math.max(1, Number(new RegExp(`${name}\\s*=\\s*["']?(\\d+)`, "i").exec(attributes)?.[1] ?? 1)));

/** The table in a model's reply, in HTML as asked, or in Markdown or LaTeX; null if there's none. */
export function readTable(reply: string): Reading | null {
  const notes: string[] = [];
  if (/<t[rdh][\s>]/i.test(reply)) {
    const raw = [...reply.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<tr\b|<\/tr>|<\/table>|$)/gi)].map((row) =>
      [...row[1].matchAll(/<t([hd])(\s[^>]*)?>([\s\S]*?)(?=<t[hd][\s>]|<\/t[hd]>|$)/gi)].map((c): Raw => ({
        text: cellText(c[3]), rows: span(c[2] ?? "", "rowspan"), cols: span(c[2] ?? "", "colspan"), title: c[1].toLowerCase() === "h",
      })));
    return layOut(raw, notes, !/<\/table>/i.test(reply));
  }
  const latex = /\\begin\{tabular/.test(reply) ? findTables(reply)[0]?.table : null;
  if (latex) {
    const g = gridOf(latex);
    const ruled = latex.rows.findIndex((r, i) => i > 0 && r.rules.some((x) => x.kind === "full"));
    return { rows: g.rows, cols: g.cols, head: ruled > 0 && ruled <= 3 ? ruled : 1, cells: g.cells.map(({ row, col, rows, cols, text }) => ({ row, col, rows, cols, text })), notes };
  }
  const lines = reply.split("\n").map((l) => l.trim()).filter((l) => /^\|.*\|$/.test(l));
  if (lines.length < 2) return null;
  const isRule = (l: string) => /^[|\s:-]+$/.test(l) && l.includes("-");
  const at = lines.findIndex(isRule);
  const raw = lines.filter((l) => !isRule(l)).map((l, i) =>
    l.slice(1, -1).split(/(?<!\\)\|/).map((c): Raw => ({ text: cellText(c.replace(/\\\|/g, "|")), rows: 1, cols: 1, title: i < at })));
  return layOut(raw, notes, false);
}

/** The table as LaTeX, with the few lines booktabs advises and numbers lined up. */
export function tableLatex(r: Reading, multirow: boolean): string {
  const at = (row: number, col: number) => r.cells.find((c) => row >= c.row && row < c.row + c.rows && col >= c.col && col < c.col + c.cols);
  const columns = Array.from({ length: r.cols }, (_, col) => {
    const long = r.cells.some((c) => c.col === col && c.cols === 1 && c.row >= r.head && c.text.length > 14);
    return col === 0 || long ? "l" : "c";
  });
  const lines: string[] = [];
  for (let row = 0; row < r.rows; row++) {
    const parts: string[] = [];
    for (let col = 0; col < r.cols; ) {
      const c = at(row, col);
      let text = c && c.row === row ? c.text : "";
      if (c && c.row === row && c.rows > 1) text = `\\multirow{${c.rows}}{*}{${text}}`;
      const cols = c?.cols ?? 1;
      parts.push(cols > 1 ? `\\multicolumn{${cols}}{c}{${text}}` : text);
      col += cols;
    }
    const under = row < r.head - 1
      ? r.cells.filter((c) => c.cols > 1 && c.text && c.row + c.rows - 1 === row).map((c) => ` \\cline{${c.col + 1}-${c.col + c.cols}}`).join("")
      : row === r.head - 1 ? " \\hline" : "";
    lines.push(`${parts.join(" & ")} \\\\${under}`);
  }
  const plain = `\\begin{tabular}{${columns.join("")}}\n${lines.join("\n")}\n\\end{tabular}`;
  const t = findTables(plain)[0]?.table;
  if (!t) return plain;
  t.multirow = multirow;
  return write(change(t, { across: "few", down: "none", titles: "keep", cells: "numbers", space: "keep", number: false, sort: null }));
}

// ---- Equations ----------------------------------------------------------

/** The formula in a model's reply: no fences, delimiters, number or blank lines. "" if there's none. */
export function readEquation(reply: string): string {
  const fenced = /```[a-z]*\n?([\s\S]*?)(```|$)/i.exec(reply);
  let text = (fenced ? fenced[1] : reply).trim();
  const inside = /\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$|\\\(([\s\S]*?)\\\)/.exec(text);
  if (inside) text = inside[1] ?? inside[2] ?? inside[3];
  text = text.trim().replace(/^\$([^$]*)\$$/, "$1");
  text = text.replace(/\\(begin|end)\s*\{(equation|displaymath|math)\*?\}/g, "")
    .replace(/\\(begin|end)\s*\{(?:align|eqnarray|flalign|split)\*?\}/g, "\\$1{aligned}")
    .replace(/\\(begin|end)\s*\{(?:gather|multline)\*?\}/g, "\\$1{gathered}")
    .replace(/\\(tag\*?|label)\s*\{[^{}]*\}|\\(notag|nonumber)(?![A-Za-z])/g, "")
    .replace(/(\\q?quad|\\hspace\{[^}]*\}|~|\s{2,})+\s*\(\d+(\.\d+)?[a-z]?\)\s*$/, "")
    .replace(/\n\s*\n/g, "\n")
    .trim();
  // Several lines outside any environment.
  const bare = text.replace(/\\begin\s*\{([^}]+)\}[\s\S]*\\end\s*\{\1\}/g, "");
  if (/\\\\/.test(bare)) {
    const env = /(^|[^\\])&/.test(bare) ? "aligned" : "gathered";
    text = `\\begin{${env}}\n${text.replace(/\\\\\s*$/, "")}\n\\end{${env}}`;
  }
  return text;
}

/** Why a formula can't be right as it is, or "". */
export function equationProblem(text: string): string {
  if (!text.trim()) return "There's no formula yet.";
  let depth = 0;
  for (const m of text.matchAll(/\\[\s\S]|[{}]/g)) {
    if (m[0] === "{") depth++;
    else if (m[0] === "}" && --depth < 0) break;
  }
  if (depth !== 0) return depth > 0 ? "A } is missing." : "There's a } too many.";
  const count = (re: RegExp) => (text.match(re) ?? []).length;
  if (count(/\\left(?![A-Za-z])/g) !== count(/\\right(?![A-Za-z])/g)) return "\\left and \\right don't pair up.";
  if (count(/\\begin\s*\{/g) !== count(/\\end\s*\{/g)) return "\\begin and \\end don't pair up.";
  return "";
}

const indent = (text: string, by: string) => text.split("\n").map((l) => (l ? by + l : l)).join("\n");

export const equationLatex = (text: string, numbered: boolean) =>
  numbered ? `\\begin{equation}\n${indent(text, "  ")}\n\\end{equation}` : `\\[\n${indent(text, "  ")}\n\\]`;

// ---- Into the document ---------------------------------------------------

/** A label from a caption: its first few words. */
const slug = (caption: string) => caption.toLowerCase().replace(/\\[a-z]+/g, "").match(/[a-z0-9]+/g)?.slice(0, 4).join("-") ?? "";

/** A label like `wanted` that no source uses yet. */
export function freeLabel(kind: string, caption: string, sources: string[]): string {
  const name = slug(caption);
  if (!name) return "";
  const used = (l: string) => sources.some((s) => s.includes(`\\label{${l}}`));
  let label = `${kind}:${name}`;
  for (let n = 2; used(label); n++) label = `${kind}:${name}-${n}`;
  return label;
}

export function tableFloat(tabular: string, caption: string, label: string): string {
  return ["\\begin{table}[t]", "  \\centering", `  \\caption{${caption}}`, ...(label ? [`  \\label{${label}}`] : []), indent(tabular, "  "), "\\end{table}"].join("\n");
}

export function figureFloat(path: string, caption: string, label: string): string {
  return ["\\begin{figure}[t]", "  \\centering", `  \\includegraphics[width=\\linewidth]{${path}}`, `  \\caption{${caption}}`, ...(label ? [`  \\label{${label}}`] : []), "\\end{figure}"].join("\n");
}

/**
 * The source with `text` put in at the cursor, on lines of its own. A float goes after the
 * paragraph's line, so it doesn't cut a sentence; an equation goes where the cursor is.
 */
export function insertAt(source: string, at: number, text: string, float: boolean): { source: string; line: number } {
  const from = source.lastIndexOf("\n", at - 1) + 1;
  const next = source.indexOf("\n", at);
  const end = next < 0 ? source.length : next;
  const line = source.slice(from, end);
  const lead = /^\s*/.exec(line)![0];
  if (!line.trim()) at = from;
  else if (float || /(^|[^\\])%/.test(line.slice(0, at - from))) at = end;
  const before = source.slice(0, at).replace(/[ \t]+$/, "");
  const after = source.slice(!line.trim() ? end : at).replace(/^[ \t]+/, "");
  const blank = float ? "\n\n" : "\n";
  const gap = !before || before.endsWith(blank) ? "" : before.endsWith("\n") ? (float ? "\n" : "") : blank;
  const tail = !after ? "\n" : after.startsWith(blank) ? "" : after.startsWith("\n") ? (float ? "\n" : "") : blank;
  return { source: `${before}${gap}${indent(text, lead)}${tail}${after}`, line: `${before}${gap}`.split("\n").length };
}
