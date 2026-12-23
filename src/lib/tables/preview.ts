// Typesetting one table on its own, to see it and to measure how far it sticks out.
import { partDocument } from "../tex/problems";
import { addPackage, isLoaded, loadedPackages } from "../ai/fix";
import { masked, type Table } from "./table";

/** `main` with the packages it doesn't load yet added, or null if it has no preamble to add them to. */
export function withPackages(main: string, needed: string[], loaded: string[]): string | null {
  let out: string | null = main;
  // The ACM class loads these itself, and its fonts clash with a second amssymb.
  const has = /\\documentclass\s*(\[[^\]]*\])?\s*\{acmart\}/.test(masked(main)) ? [...loaded, "booktabs", "amsmath", "amssymb", "amsfonts"] : loaded;
  for (const name of needed) if (out !== null && !isLoaded(name, [...has, ...loadedPackages(out)])) out = addPackage(out, name);
  return out;
}

/** A document with only this table, in the size and width it has in its place. */
export function tableDocument(main: string, t: Pick<Table, "float" | "setup">, text: string, wide: boolean): string | null {
  const whole = wide || t.float?.env === "table*";
  const beamer = /\\documentclass\s*(\[[^\]]*\])?\s*\{beamer\}/.test(masked(main));
  const body = `\\pagestyle{empty}\\thispagestyle{empty}${whole ? "\\onecolumn" : ""}\\noindent${t.setup}\\relax\n${text}\n`;
  const part = partDocument(main, "\u0000");
  if (part === null) return null;
  const inside = beamer ? `\\setbeamertemplate{navigation symbols}{}\\begin{frame}\n${body}\\end{frame}\n` : body;
  return part.replace("\\input{\u0000}\n", () => inside);
}

/** How far the table sticks out of its column, in points; Infinity when wrapped columns got no room. */
export function overflow(log: string): number {
  if (/X Columns too narrow/.test(log)) return Infinity;
  return Math.max(0, ...[...log.matchAll(/Overfull \\hbox \(([\d.]+)pt too wide\)/g)].map((m) => Number(m[1])));
}

/** Less than this can't be seen. */
export const TOLERANCE = 0.5;
