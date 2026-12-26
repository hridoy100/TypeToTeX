// A map of the whole project, in the order it's printed: every paragraph, table, figure,
// equation and reference with its section, its number and the place in the source it comes from.
import { findFigures, type Figure } from "../tex/figures";
import { uncommented } from "../tex/structure";
import { outline } from "../outline";
import { gridOf } from "../tables/arrange";
import { findTables, headerRows, type Table } from "../tables/table";
import { readable, type Names } from "./readable";

export type Kind = "overview" | "text" | "table" | "figure" | "equation" | "code" | "reference";

export interface TableData {
  /** The columns' names; a name above several columns is put in front of each. */
  columns: string[];
  rows: string[][];
}

export interface Passage {
  kind: Kind;
  file: string;
  /** Lines in the source, 1-based. */
  line: number;
  end: number;
  /** Its number and title, "Table 2: Latency", or the section's for a paragraph. */
  name: string;
  /** The section it's in. */
  section: string;
  text: string;
  /** Labels it refers to. */
  refers: string[];
  label: string | null;
  tables?: TableData[];
  figure?: Figure;
  /** The code that draws the figure. */
  drawing?: string | null;
}

export interface ProjectMap {
  title: string;
  passages: Passage[];
  /** Which passage a label is in. */
  labels: Map<string, Passage>;
  /** The LaTeX of each passage: a figure's is its caption. A paragraph's begins on the passage's line, without comments. */
  source: Map<Passage, string>;
  names: Names;
  /** Every heading, and how many passages come before it. */
  headings: Heading[];
  /** The files the paper is made of. */
  used: Set<string>;
}

export interface Heading { name: string; level: number; file: string; line: number; at: number }

const TABLE_FLOAT = /^(?:table\*?|sidewaystable\*?|longtable|wraptable)$/;
const EQUATION = /^(?:equation|align|gather|multline|eqnarray|flalign|alignat|displaymath)\*?$/;
const CODE = /^(?:lstlisting|verbatim|Verbatim|minted|algorithm|algorithm2e|algorithmic)\*?$/;
/** Paragraphs are put together until they're about this long. */
const PIECE = 450;
const LONGEST = 900;

/** The balanced {...} at `open`. */
function group(text: string, open: number): string | null {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}
const argument = (text: string, command: RegExp) => {
  const m = command.exec(text);
  return m ? group(text, m.index + m[0].length - 1) : null;
};
const clean = (text: string) => text.split("\n").map(uncommented).join("\n");

/** What `from` calls a file of the project: \input{sections/results}. */
function resolve(name: string, main: string, from: string, files: Record<string, string>): string | null {
  const folder = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "");
  for (const base of [folder(main), folder(from), ""]) {
    const parts: string[] = [];
    for (const p of (base + name).split("/")) p === ".." ? parts.pop() : p && p !== "." && parts.push(p);
    const path = parts.join("/");
    for (const p of [path, `${path}.tex`]) if (p in files) return p;
  }
  return null;
}

/** The cells of a table with joined ones repeated in each place they cover. */
export function tableData(t: Table, names?: Names): TableData | null {
  const g = gridOf(t);
  if (g.problem) return null;
  const at: string[][] = Array.from({ length: g.rows }, () => Array(g.cols).fill(""));
  for (const c of g.cells) {
    const text = readable(c.text, names);
    for (let r = c.row; r < c.row + c.rows; r++) for (let k = c.col; k < c.col + c.cols; k++) if (at[r]) at[r][k] = text;
  }
  const head = headerRows(t);
  const columns = Array.from({ length: g.cols }, (_, k) => [...new Set(at.slice(0, head).map((r) => r[k]).filter(Boolean))].join(" "));
  const rows = at.slice(head).filter((r) => r.some(Boolean));
  return { columns, rows };
}

interface Reference { key: string; short: string; full: string; file: string; line: number }

/** The entries of a .bib file. */
function bibliography(text: string, file: string): Reference[] {
  const out: Reference[] = [];
  for (const m of text.matchAll(/^[ \t]*@(\w+)\s*\{\s*([^,\s}]+)\s*,/gm)) {
    if (/^(?:comment|string|preamble)$/i.test(m[1])) continue;
    const body = group(text, text.indexOf("{", m.index)) ?? "";
    const field = (name: string) => {
      const f = new RegExp(`(?:^|[,\\s])${name}\\s*=\\s*`, "i").exec(body);
      if (!f) return "";
      const at = f.index + f[0].length;
      const value = body[at] === "{" ? group(body, at) : body[at] === '"' ? body.slice(at + 1, body.indexOf('"', at + 1)) : /^[^,\n}]*/.exec(body.slice(at))![0];
      return readable(value ?? "");
    };
    const people = field("author").split(/\s+and\s+/i).filter(Boolean);
    const last = people.map((p) => (p.includes(",") ? p.split(",")[0] : p.split(" ").at(-1)!).trim());
    const who = last.length > 2 ? `${last[0]} et al.` : last.join(" and ") || m[2];
    const year = field("year") || field("date").slice(0, 4);
    const venue = field("journal") || field("booktitle") || field("publisher") || field("howpublished");
    out.push({
      key: m[2], file, line: text.slice(0, m.index).split("\n").length + (/^[\s]*\n/.test(m[0]) ? 1 : 0), short: `${who}${year ? ` ${year}` : ""}`,
      full: `${people.map((p) => (p.includes(",") ? p.split(",").reverse().join(" ").trim() : p)).join(", ") || m[2]}${year ? ` (${year})` : ""}: ${field("title") || "no title"}.${venue ? ` ${venue}.` : ""}`,
    });
  }
  return out;
}

/** The words a TikZ drawing prints, and the numbers a pgfplots chart plots. */
function drawingText(code: string): string {
  const plain = clean(code);
  const nodes = [...plain.matchAll(/\bnode\b[^{};]*\{((?:[^{}]|\{[^{}]*\})*)\}/g)].map((m) => readable(m[1])).filter(Boolean);
  const settings = [...plain.matchAll(/\b(title|xlabel|ylabel|legend entries|symbolic x coords)\s*=\s*(\{(?:[^{}]|\{[^{}]*\})*\}|[^,\]]*)/g)].map((m) => `${m[1]}: ${readable(m[2])}`);
  const legends = [...plain.matchAll(/\\addlegendentry\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)].map((m) => readable(m[1]));
  const plots = [...plain.matchAll(/coordinates\s*\{([^{}]*)\}/g)].map((m, i) => `${legends[i] ?? `series ${i + 1}`}: ${m[1].trim().replace(/\s+/g, " ")}`);
  return [nodes.length ? `Words in the drawing: ${[...new Set(nodes)].join("; ")}.` : "", ...settings, ...plots].filter(Boolean).join("\n").slice(0, 1400);
}

export function readProject(all: Record<string, string>, main: string | null): ProjectMap {
  // Printed order starts from the main document; files it doesn't use come last.
  const files = Object.fromEntries(Object.entries(all).map(([p, t]) => [p, t.replace(/\r\n?/g, "\n")]));
  const start = main && main in files ? main : Object.keys(files).find((f) => f.endsWith(".tex") && /\\documentclass/.test(files[f])) ?? null;
  const references = Object.entries(files).filter(([p]) => p.endsWith(".bib")).flatMap(([p, t]) => bibliography(t, p));
  const chapters = start !== null && /\\documentclass(?:\[[^\]]*\])?\s*\{(?:report|book|memoir|scrreprt|scrbook)\}/.test(clean(files[start]));

  const labels = new Map<string, Passage>();
  const called = new Map<string, string>();
  const passages: Passage[] = [];
  /** What each passage's text is made of, read once every number is known. */
  const raw = new Map<Passage, string>();
  const headings: Heading[] = [];
  const counts = { figure: 0, table: 0, equation: 0 };
  const numbers = [0, 0, 0, 0, 0, 0];
  const visited = new Set<string>();
  let appendix = false;
  /** Reading files the main document doesn't use. */
  let outside = false;
  let section = "";
  let title = "";
  const abstractOf = new Set<Passage>();

  const numbered = (what: keyof typeof counts, by = 1) => {
    counts[what] += by;
    return chapters && numbers[1] ? `${numbers[1]}.${counts[what]}` : String(counts[what]);
  };
  const add = (p: Omit<Passage, "text" | "refers" | "section"> & { section?: string }, latex: string): Passage => {
    const out: Passage = { section, ...p, text: "", refers: [...clean(latex).matchAll(/\\[A-Za-z]*ref\*?\s*\{([^{}]*)\}/g)].flatMap((m) => m[1].split(",").map((k) => k.trim())) };
    passages.push(out);
    raw.set(out, latex);
    return out;
  };
  // An old copy of the paper has the same labels: the paper's own count.
  const call = (key: string, text: string) => {
    if (!outside || !called.has(key)) called.set(key, text);
  };
  const name = (key: string, text: string, p: Passage) => {
    if (outside && called.has(key)) return;
    call(key, text);
    labels.set(key, p);
  };
  const labelsIn = (text: string) => [...clean(text).matchAll(/\\label\s*\{([^{}]*)\}/g)].map((m) => m[1].trim());

  const walk = (file: string) => {
    if (visited.has(file)) return;
    visited.add(file);
    const source = files[file];
    const lines = source.split("\n");
    const plain = lines.map(uncommented);
    const whole = plain.join("\n");
    if (!title) title = readable(argument(whole, /\\title\s*(?:\[[^\]]*\])?\s*\{/) ?? "");
    const heads = new Map(outline(source).map((h) => [h.line, h]));
    const figures = new Map(findFigures(source).map((f) => [f.begin, f]));
    const found = findTables(source);
    let i = 0;
    let last = lines.length;
    if (/\\documentclass/.test(whole)) {
      const begin = plain.findIndex((l) => /\\begin\s*\{document\}/.test(l));
      if (begin >= 0) i = begin;
    }
    const end = plain.findIndex((l) => /\\end\s*\{document\}/.test(l));
    if (end >= 0) last = end;
    plain[i] = plain[i]?.replace(/\\begin\s*\{document\}/, "") ?? "";

    let part: string[] = [];
    let from = 0;
    const flush = () => {
      const latex = part.join("\n");
      part = [];
      if (readable(latex).replace(/[^\p{L}\d]/gu, "").length < 3) return;
      const p = add({ kind: "text", file, line: from + 1, end: i, name: section || "Beginning", label: null }, latex);
      if (section === "Abstract") abstractOf.add(p);
      for (const key of labelsIn(latex)) if (!called.has(key)) name(key, section, p);
    };
    /** The last line of the environment that begins on line `at`. */
    const closes = (env: string, at: number) => {
      let depth = 0;
      for (let k = at; k < last; k++) {
        for (const m of plain[k].matchAll(/\\(begin|end)\s*\{([^{}]*)\}/g)) if (m[2] === env) depth += m[1] === "begin" ? 1 : -1;
        if (depth <= 0) return k;
      }
      return -1;
    };

    for (; i < last; i++) {
      let line = plain[i];
      const head = heads.get(i + 1);
      if (head) {
        flush();
        const { level } = head;
        const starred = /\\[a-z]+\*/.test(line);
        if (!starred && level <= 4) {
          numbers[level]++;
          numbers.fill(0, level + 1);
          if (level === 1) Object.assign(counts, { figure: 0, table: 0, equation: 0 });
        }
        const first = chapters ? 1 : 2;
        const number = starred || level < first || level > 4 ? "" : numbers.slice(first, level + 1).map((n, k) => (k === 0 && appendix ? String.fromCharCode(64 + n) : n)).join(".");
        const readTitle = readable(head.title);
        if (level < 5) section = `${number ? `${number} ` : ""}${readTitle}`;
        headings.push({ name: `${number ? `${number} ` : ""}${readTitle}`, level, file, line: i + 1, at: passages.length });
        const spoken = number ? `${chapters && level === 1 ? "Chapter" : "Section"} ${number}` : `"${readTitle}"`;
        const rest = lines.slice(i, i + 2).join("\n");
        for (const key of labelsIn(rest)) call(key, spoken);
        // What follows on the same line is text; a run-in heading belongs to it.
        const open = line.indexOf("{", line.search(/\\(?:part|chapter|(?:sub)*section|paragraph)/));
        const inner = group(line, open);
        line = inner === null ? "" : (level === 5 ? `${inner}. ` : "") + line.slice(open + inner.length + 2);
      }
      if (/\\appendix(?![A-Za-z])/.test(line)) {
        appendix = true;
        numbers.fill(0);
      }
      const input = /\\(?:input|include|subfile)\s*\{([^{}]+)\}/.exec(line);
      if (input) {
        const path = resolve(input[1].trim(), start ?? file, file, files);
        if (path?.endsWith(".tex")) {
          flush();
          walk(path);
          line = line.replace(input[0], "");
        }
      }
      const env = /\\begin\s*\{([^{}]+)\}/.exec(line)?.[1];
      const figure = figures.get(i + 1);
      const bare = found.find((t) => t.line === i + 1);
      const close = env ? closes(env, i) : -1;
      if (env && close >= 0 && (figure || TABLE_FLOAT.test(env) || EQUATION.test(env) || CODE.test(env) || (bare && close >= bare.endLine - 1))) {
        const before = line.slice(0, line.indexOf("\\begin"));
        if (before.trim()) part.push(before);
        flush();
        const latex = lines.slice(i, close + 1).join("\n");
        const block = clean(latex);
        const at = { file, line: i + 1, end: close + 1 };
        const keys = labelsIn(latex);
        const caption = figure?.caption ?? argument(block, /\\caption(?:of\s*\{[^{}]*\})?\s*(?:\[[^\]]*\])?\s*\{/);
        if (figure) {
          const n = caption !== null ? numbered("figure") : "";
          const drawing = figure.tikz ?? figure.inputs.map((x) => resolve(x, start ?? file, file, files)).map((p) => (p && /\\begin\s*\{tikzpicture\}|\\draw\b|\\node\b/.test(files[p]) ? (visited.add(p), files[p]) : null)).find(Boolean) ?? null;
          const p = add({ kind: "figure", ...at, name: n ? `Figure ${n}` : "Unnumbered figure", label: figure.label, figure, drawing }, caption ?? "");
          keys.forEach((key, k) => name(key, keys.length > 1 && key !== keys.at(-1) ? `Figure ${n}${String.fromCharCode(97 + k)}` : `Figure ${n}`, p));
        } else if (TABLE_FLOAT.test(env) || bare) {
          const n = caption !== null ? numbered("table") : "";
          const p = add({ kind: "table", ...at, name: n ? `Table ${n}` : "Unnumbered table", label: keys[0] ?? null }, caption ?? "");
          raw.set(p, latex);
          for (const key of keys) name(key, `Table ${n}`, p);
        } else if (EQUATION.test(env)) {
          const rows = /^(?:align|gather|eqnarray|flalign|alignat)$/.test(env) ? block.split("\\\\") : [block];
          const own: string[] = [];
          for (const row of rows) {
            const n = env.endsWith("*") || env === "displaymath" || /\\(?:nonumber|notag)/.test(row) ? "" : numbered("equation");
            if (n) own.push(n);
            for (const key of labelsIn(row)) call(key, `Equation ${n}`);
          }
          const p = add({ kind: "equation", ...at, name: own.length ? `Equation${own.length > 1 ? "s" : ""} ${own.length > 1 ? `${own[0]} to ${own.at(-1)}` : own[0]}` : "Unnumbered equation", label: keys[0] ?? null }, latex);
          for (const key of keys) if (!outside || !labels.has(key)) labels.set(key, p);
        } else {
          const p = add({ kind: "code", ...at, name: caption ? readable(caption) : "Code", label: keys[0] ?? null }, latex);
          for (const key of keys) name(key, p.name, p);
        }
        i = close;
        continue;
      }
      if (env === "abstract") {
        flush();
        section = "Abstract";
      }
      if (env === "thebibliography" && close >= 0) {
        flush();
        const items = lines.slice(i, close).join("\n");
        for (const m of items.matchAll(/\\bibitem\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}([\s\S]*?)(?=\\bibitem|$)/g)) {
          const full = readable(m[2]);
          const year = /\b(?:19|20)\d\d\b/.exec(full)?.[0];
          references.push({ key: m[1], short: `${full.split(/[.,]/)[0]}${year ? ` ${year}` : ""}`.trim().slice(0, 60), full, file, line: i + items.slice(0, m.index).split("\n").length });
        }
        i = close;
        continue;
      }
      if (!line.trim()) {
        if (part.join("\n").length > PIECE) flush();
        else if (part.length) part.push("");
        continue;
      }
      if (!part.some((l) => l.trim())) [part, from] = [[], i];
      part.push(line);
      // A very long paragraph is split between lines, or it would crowd out everything else.
      if (part.join("\n").length > 2 * LONGEST) {
        i++;
        flush();
        i--;
      }
      if (/\\end\s*\{abstract\}/.test(line)) {
        i++;
        flush();
        i--;
        section = "";
      }
    }
    flush();
  };
  if (start) walk(start);
  const used = new Set(visited);
  for (const f of Object.keys(files)) {
    if (!f.endsWith(".tex") || visited.has(f)) continue;
    outside = start !== null;
    appendix = false;
    Object.assign(counts, { figure: 0, table: 0, equation: 0 });
    section = `${f}, which the main document doesn't use`;
    numbers.fill(0);
    walk(f);
  }

  /** Whether something is in the paper, not in another file of its folder. */
  const own = (p: { file: string }) => start === null || used.has(p.file);
  const byKey = new Map(references.map((r) => [r.key, r]));
  const names: Names = { label: (k) => called.get(k), cite: (k) => byKey.get(k)?.short };
  for (const p of passages) {
    const latex = raw.get(p)!;
    if (p.kind === "table") {
      const caption = readable(argument(clean(latex), /\\caption(?:of\s*\{[^{}]*\})?\s*(?:\[[^\]]*\])?\s*\{/) ?? "", names);
      p.tables = findTables(latex).flatMap((t) => (t.table ? [tableData(t.table, names)] : [])).filter((t): t is TableData => !!t);
      p.name += caption ? `: ${caption}` : "";
      p.text = p.tables.length
        ? p.tables.map((t) => [t.columns.some(Boolean) ? t.columns.join(" | ") : "", ...t.rows.map((r) => r.join(" | "))].filter(Boolean).join("\n")).join("\n\n").slice(0, 2500)
        : readable(latex.replace(/\\\\/g, "\n").replace(/&/g, " | "), names);
    } else if (p.kind === "figure") {
      const caption = readable(latex, names);
      p.name += caption ? `: ${caption}` : "";
      p.text = [p.drawing ? drawingText(p.drawing) : "", p.figure!.graphics.length ? `Image: ${p.figure!.graphics.map((g) => g.path).join(", ")}` : ""].filter(Boolean).join("\n");
    } else if (p.kind === "equation" || p.kind === "code") p.text = clean(latex).replace(/\\label\s*\{[^{}]*\}/g, "").trim().slice(0, 1500);
    else p.text = readable(latex, names);
    if (!own(p) && p.kind !== "text") p.name += ` (in ${p.file}, not in the paper)`;
  }

  const cited = new Map<string, Passage[]>();
  for (const p of passages) for (const m of clean(raw.get(p)!).matchAll(/\\[A-Za-z]*cite[A-Za-z]*\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/g)) for (const k of m[1].split(",")) cited.set(k.trim(), [...(cited.get(k.trim()) ?? []), p]);
  for (const r of references) {
    const where = [...new Set((cited.get(r.key) ?? []).map((p) => `${p.section || p.name} (${p.file}, line ${p.line})`))];
    passages.push({ kind: "reference", file: r.file, line: r.line, end: r.line, name: `Reference ${r.short}`, section: "References", text: `${r.full} Key: ${r.key}. ${where.length ? `Cited in ${where.slice(0, 4).join("; ")}.` : "Never cited."}`, refers: [], label: null });
  }

  const count = (kind: Kind) => passages.filter((p) => p.kind === kind && own(p) && !p.name.startsWith("Unnumbered")).length;
  const words = passages.filter((p) => p.kind === "text" && used.has(p.file)).reduce((n, p) => n + (p.text.match(/[\p{L}\d][\p{L}\d'’-]*/gu)?.length ?? 0), 0);
  const listed = (kind: Kind) => passages.filter((p) => p.kind === kind && own(p)).map((p) => `${p.name.slice(0, 90)} (${p.file}, line ${p.line})`).join("; ");
  const many = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;
  const tops = headings.filter((h) => h.level <= 2 && own(h));
  const undescribed = passages.filter((p) => p.figure && own(p) && !p.figure.described);
  const uncited = references.filter((r) => !cited.has(r.key));
  const missing = [...new Set(passages.filter(own).flatMap((p) => p.refers).filter((k) => k && !k.includes("#") && !called.has(k)))];
  const file = start ?? Object.keys(files)[0] ?? "";
  passages.unshift({
    kind: "overview", file, line: 1, end: 1, name: "Project overview", section: "", refers: [], label: null,
    text: [
      title ? `Title: ${title}` : "",
      `It has ${chapters ? `${many(tops.filter((h) => h.level === 1).length, "chapter")} with ${many(tops.filter((h) => h.level === 2).length, "section")}` : many(tops.length, "section")}, ${many(count("figure"), "numbered figure")}, ${many(count("table"), "numbered table")}, ${many(count("equation"), "numbered equation block")} and ${many(references.length, "reference")}, with about ${words} words of text.`,
      `${chapters ? "Chapters and sections" : "Sections"}: ${tops.map((h) => `${h.name} (${h.file}, line ${h.line})`).join("; ")}`,
      count("figure") ? `Figures: ${listed("figure")}` : "",
      count("table") ? `Tables: ${listed("table")}` : "",
      undescribed.length ? `Figures without a description for screen readers: ${undescribed.map((p) => p.name.split(":")[0]).join(", ")}` : "",
      uncited.length ? `References never cited: ${uncited.map((r) => r.short).join(", ")}` : "",
      missing.length ? `Labels that are referred to but don't exist: ${missing.join(", ")}` : "",
    ].filter(Boolean).join("\n"),
  });
  // The overview came in front.
  return { title, passages, labels, source: raw, names, headings: headings.map((h) => ({ ...h, at: h.at + 1 })), used };
}
