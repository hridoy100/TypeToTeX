// What a figure of the project is made of: its image, the words printed in it, or the code that draws it.
import { api } from "../api";
import type { Figure } from "../tex/figures";
import { uncommented } from "../tex/structure";
import { app } from "../store.svelte";
import { GRAPHIC_EXTENSIONS, figureImage, pdfText } from "./images";

function normalize(path: string): string {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (part === ".." && out.length) out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

export interface FigureImage {
  image: Blob | null;
  /** A file the browser can't draw, such as EPS. */
  unreadable: string | null;
  words: string | null;
}

/** The figure's first image the browser can draw, found as TeX would (also via \graphicspath). */
export async function imageOf(figure: Figure, main: string, mainText: string, files: string[]): Promise<FigureImage> {
  const known = new Set(files);
  const base = main.includes("/") ? main.slice(0, main.lastIndexOf("/") + 1) : "";
  const preamble = mainText.split("\n").map(uncommented).join("\n");
  const dirs = ["", ...[...(/\\graphicspath\s*\{((?:\s*\{[^}]*\})*)\s*\}/.exec(preamble)?.[1] ?? "").matchAll(/\{([^}]*)\}/g)].map((m) => m[1])];
  let unreadable: string | null = null;
  for (const g of figure.graphics) {
    const hasExt = /\.[A-Za-z0-9]+$/.test(g.path);
    const names = hasExt ? [g.path] : GRAPHIC_EXTENSIONS.map((e) => g.path + e);
    const path = dirs.flatMap((dir) => names.map((n) => normalize(base + dir + n))).find((p) => known.has(p));
    if (!path) continue;
    const bytes = await api.readBinary(path);
    const image = await figureImage(path, bytes).catch(() => null);
    // A PDF figure's printed words help any model, and let one that can't see describe it.
    const words = path.toLowerCase().endsWith(".pdf") ? (await pdfText(bytes).catch(() => "")) || null : null;
    if (image) return { image, unreadable: null, words: words && words.split(/\s+/).length >= 3 ? words : null };
    unreadable ??= path;
  }
  return { image: null, unreadable, words: null };
}

/** The TikZ code that draws the figure: in it, or in a file it \input's. */
export async function drawingOf(figure: Figure, main: string, files: string[]): Promise<string | null> {
  if (figure.tikz) return figure.tikz;
  const known = new Set(files);
  const base = main.includes("/") ? main.slice(0, main.lastIndexOf("/") + 1) : "";
  for (const input of figure.inputs) {
    const path = [input, `${input}.tex`].map((p) => normalize(base + p)).find((p) => known.has(p));
    if (!path) continue;
    const text = await app.textOf(path).catch(() => "");
    if (/\\begin\s*\{tikzpicture\}|\\draw\b|\\node\b/.test(text)) return text;
  }
  return null;
}
