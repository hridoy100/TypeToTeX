/**
 * Figures in LaTeX sources and whether screen-reader users get a description of them:
 * \Description{...} in the ACM class (acmart), or alt={...} on \includegraphics elsewhere.
 */
import type { Diagnostic } from "../api";
import { uncommented } from "./structure";

const FIGURE_ENVS = new Set(["figure", "figure*", "wrapfigure", "sidewaysfigure", "subfigure"]);

export interface Graphic {
  /** 1-based line of the \includegraphics. */
  line: number;
  path: string;
  /** Whether it has an alt={...} key already. */
  alt: boolean;
  /** Its own caption, as one part of a figure. */
  caption: string | null;
}

export interface Figure {
  env: string;
  /** Lines of \begin and \end, 1-based. */
  begin: number;
  end: number;
  caption: string | null;
  /** Last line of the caption, for putting \Description after it. */
  captionEnd: number | null;
  label: string | null;
  described: boolean;
  graphics: Graphic[];
  /** Files the figure \input's, such as a TikZ drawing kept in tikz/x.tikz. */
  inputs: string[];
  /** A tikzpicture written in the figure itself. */
  tikz: string | null;
}

/** The text of the {...} argument starting at `open` (an index of "{"), and where it ends. */
function argument(text: string, open: number): { text: string; end: number } | null {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return { text: text.slice(open + 1, i), end: i };
  }
  return null;
}

/** Parts of a figure with captions of their own: subfigure, \subfloat and \subcaptionbox. */
function partsIn(body: string): Array<{ from: number; to: number; caption: string | null }> {
  const out: Array<{ from: number; to: number; caption: string | null }> = [];
  const tidy = (text: string | undefined) => text?.replace(/\\label\s*\{[^{}]*\}/g, "").replace(/\s+/g, " ").trim() || null;
  for (const m of body.matchAll(/\\begin\s*\{subfigure\}[\s\S]*?\\end\s*\{subfigure\}/g)) {
    const c = /\\caption\s*(\[[^\]]*\])?\s*\{/.exec(m[0]);
    out.push({ from: m.index, to: m.index + m[0].length, caption: tidy(c ? argument(m[0], c.index + c[0].length - 1)?.text : undefined) });
  }
  for (const m of body.matchAll(/\\(?:subfloat|subfigure)\s*(?:\[((?:[^\[\]{}]|\{[^{}]*\})*)\]\s*)?\{/g)) {
    const inner = argument(body, m.index + m[0].length - 1);
    if (inner) out.push({ from: m.index, to: inner.end + 1, caption: tidy(m[1]) });
  }
  for (const m of body.matchAll(/\\subcaptionbox\s*\{/g)) {
    const name = argument(body, m.index + m[0].length - 1);
    const open = name ? /^\s*(?:\[[^\]]*\]\s*)*\{/.exec(body.slice(name.end + 1)) : null;
    const inner = name && open ? argument(body, name.end + open[0].length) : null;
    if (name && inner) out.push({ from: m.index, to: inner.end + 1, caption: tidy(name.text) });
  }
  return out;
}

/** Every figure environment in a source, outermost only (subfigures belong to their figure). */
export function findFigures(source: string): Figure[] {
  const lines = source.split("\n");
  const plain = lines.map(uncommented);
  const out: Figure[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /\\begin\s*\{([^}]+)\}/.exec(plain[i]);
    if (!m || !FIGURE_ENVS.has(m[1]) || m[1] === "subfigure") continue;
    const env = m[1];
    let end = -1;
    let depth = 0;
    for (let j = i; j < lines.length; j++) {
      for (const t of plain[j].matchAll(/\\(begin|end)\s*\{([^}]+)\}/g)) {
        if (t[2] !== env) continue;
        depth += t[1] === "begin" ? 1 : -1;
        if (depth === 0) {
          end = j;
          break;
        }
      }
      if (end >= 0) break;
    }
    if (end < 0) continue; // never closed: the structure check reports that
    const body = plain.slice(i, end + 1).join("\n");
    const lineAt = (index: number) => i + body.slice(0, index).split("\n").length;

    let caption: string | null = null;
    let captionEnd: number | null = null;
    // The figure's own caption and label, not those of a part of it.
    const parts = partsIn(body);
    let own = body;
    for (const p of parts) own = own.slice(0, p.from) + own.slice(p.from, p.to).replace(/[^\n]/g, " ") + own.slice(p.to);
    const c = /\\caption\s*(\[[^\]]*\])?\s*\{/.exec(own);
    if (c) {
      const arg = argument(own, c.index + c[0].length - 1);
      if (arg) {
        caption = arg.text.replace(/\s+/g, " ").trim();
        captionEnd = lineAt(arg.end);
      }
    }
    const graphics: Graphic[] = [];
    for (const g of body.matchAll(/\\includegraphics\s*(\*)?\s*(\[[^\]]*\])?\s*\{([^}]+)\}/g)) {
      graphics.push({ line: lineAt(g.index ?? 0), path: g[3].trim(), alt: /(^|[[,\s])alt\s*=/.test(g[2] ?? ""), caption: parts.find((p) => g.index >= p.from && g.index < p.to)?.caption ?? null });
    }
    const inputs = [...body.matchAll(/\\(?:input|include)\s*\{([^}]+)\}/g)].map((x) => x[1].trim());
    const tikz = /\\begin\s*\{tikzpicture\}[\s\S]*?\\end\s*\{tikzpicture\}/.exec(body)?.[0] ?? null;
    out.push({
      env,
      begin: i + 1,
      end: end + 1,
      caption,
      captionEnd,
      label: /\\label\s*\{([^}]+)\}/.exec(own)?.[1] ?? /\\label\s*\{([^}]+)\}/.exec(body)?.[1] ?? null,
      described: /\\Description\s*(\[[^\]]*\])?\s*\{/.test(body) || (graphics.length > 0 && graphics.every((g) => g.alt)),
      graphics,
      inputs,
      tikz,
    });
    i = end;
  }
  return out;
}

/** How this document attaches descriptions: ACM's \Description, or alt= on images. */
export function descriptionStyle(mainSource: string): "description" | "alt" {
  const plain = mainSource.split("\n").map(uncommented).join("\n");
  return /\\documentclass\s*(\[[^\]]*\])?\s*\{acmart\}/.test(plain) || /\\(newcommand|providecommand|def)\s*\{?\\Description\b/.test(plain) ? "description" : "alt";
}

export const NO_DESCRIPTION = "has no description for screen-reader users";

/** The figure a note is about: the label, else the line, as the message shows it. */
export function figureNote(figure: Figure, file: string): Diagnostic {
  const name = figure.label ? `Figure ${figure.label}` : "This figure";
  return { severity: "warning", file, line: figure.begin, message: `${name} ${NO_DESCRIPTION}.` };
}

export const isFigureNote = (d: Diagnostic) => d.severity === "warning" && d.message.endsWith(`${NO_DESCRIPTION}.`);

/**
 * Notes for figures without a description. Only figures that can take one: with ACM's
 * \Description any figure, otherwise those with images (alt= goes on \includegraphics).
 */
export function figureNotes(sources: Record<string, string>, mainFile: string): Diagnostic[] {
  const style = descriptionStyle(sources[mainFile] ?? "");
  const out: Diagnostic[] = [];
  for (const [file, source] of Object.entries(sources)) {
    for (const f of findFigures(source)) {
      if (f.described) continue;
      if (style === "alt" && f.graphics.length === 0) continue;
      out.push(figureNote(f, file));
    }
  }
  return out;
}

const SPECIAL: Record<string, string> = {
  "\\": "\\textbackslash{}", "&": "\\&", "%": "\\%", "$": "\\$", "#": "\\#", "_": "\\_",
  "{": "\\{", "}": "\\}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}",
};

/** Text safe to put in a LaTeX argument. */
export function escapeLatex(text: string): string {
  return text.replace(/[\\&%$#_{}~^]/g, (c) => SPECIAL[c]);
}

/**
 * The lines to change to give `figure` the description `text`: a \Description line after
 * the caption (ACM), or alt={...} on its first image.
 */
export function describeEdit(source: string, figure: Figure, text: string, style: "description" | "alt"): { start: number; end: number; original: string[]; replacement: string[] } | null {
  const lines = source.split("\n");
  const safe = escapeLatex(text.trim());
  if (style === "description") {
    const after = figure.captionEnd ?? figure.end - 1;
    // Indented like the figure's own lines (not a caption's continuation lines).
    const inside = lines.slice(figure.begin, figure.end - 1).find((l) => l.trim()) ?? "";
    const indent = /^\s*/.exec(inside)![0];
    return { start: after + 1, end: after, original: [], replacement: [`${indent}\\Description{${safe}}`] };
  }
  const g = figure.graphics.find((x) => !x.alt);
  if (!g) return null;
  const line = lines[g.line - 1];
  const m = /\\includegraphics\s*(\*)?\s*(\[([^\]]*)\])?\s*\{/.exec(line);
  if (!m) return null;
  const key = `alt={${safe}}`;
  const fixed = m[2] !== undefined
    ? line.slice(0, m.index) + line.slice(m.index, m.index + m[0].length).replace(/\[([^\]]*)\]/, (_, o: string) => `[${o.trim() ? `${o.trim()}, ` : ""}${key}]`) + line.slice(m.index + m[0].length)
    : line.slice(0, m.index) + `\\includegraphics${m[1] ?? ""}[${key}]{` + line.slice(m.index + m[0].length);
  return { start: g.line, end: g.line, original: [line], replacement: [fixed] };
}

/**
 * The ACM class warns about the same figures itself ("A possible image without description"
 * at the figure's end, and "Some images may lack descriptions"): leave those to the notes,
 * which point at the figure and can draft a description.
 */
export function foldClassWarnings(found: Diagnostic[], notes: Diagnostic[], sources: Record<string, string>): Diagnostic[] {
  if (!notes.length) return found;
  const spans = notes.flatMap((n) => {
    const f = n.file ? findFigures(sources[n.file] ?? "").find((x) => x.begin === n.line) : undefined;
    return f && n.file ? [{ file: n.file, begin: f.begin, end: f.end }] : [];
  });
  return found.filter((d) => {
    if (/^Some images may lack descriptions/.test(d.message)) return false;
    if (!/^A possible image without description/.test(d.message)) return true;
    return !spans.some((s) => s.file === d.file && d.line !== null && d.line >= s.begin && d.line <= s.end + 1);
  });
}
