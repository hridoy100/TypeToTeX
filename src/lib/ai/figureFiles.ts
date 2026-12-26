// What a figure of the project is made of: its image, the words printed in it, or the code that draws it.
import { api } from "../api";
import type { Figure, Graphic } from "../tex/figures";
import { uncommented } from "../tex/structure";
import { app } from "../store.svelte";
import { layoutProblems } from "../project/figureLook";
import { tableDocument } from "../tables/preview";
import { GRAPHIC_EXTENSIONS, croppedPage, figureImage, pdfWords, plainPicture } from "./images";

function normalize(path: string): string {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (part === ".." && out.length) out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

/** Most pictures of one figure shown to a model at once: more don't fit beside the question. */
export const MOST_PICTURES = 4;

export interface Picture {
  path: string;
  image: Blob;
  /** What it's called as a part of its figure. */
  caption: string | null;
  /** The words printed in it, from its PDF. */
  words: string | null;
  /** What was measured to be wrong with how its words are laid out; null when they can't be measured. */
  problems: string[] | null;
}

export interface FigurePictures {
  pictures: Picture[];
  /** How many more it has than are given. */
  more: number;
  /** A file the browser can't draw, such as EPS. */
  unreadable: string | null;
}

/** The project's file that a graphic names, found as TeX would (also via \graphicspath). */
export function fileOf(g: Pick<Graphic, "path">, main: string, mainText: string, files: string[]): string | null {
  const known = new Set(files);
  const base = main.includes("/") ? main.slice(0, main.lastIndexOf("/") + 1) : "";
  const preamble = mainText.split("\n").map(uncommented).join("\n");
  const dirs = ["", ...[...(/\\graphicspath\s*\{((?:\s*\{[^}]*\})*)\s*\}/.exec(preamble)?.[1] ?? "").matchAll(/\{([^}]*)\}/g)].map((m) => m[1])];
  const names = /\.[A-Za-z0-9]+$/.test(g.path) ? [g.path] : GRAPHIC_EXTENSIONS.map((e) => g.path + e);
  return dirs.flatMap((dir) => names.map((n) => normalize(base + dir + n))).find((p) => known.has(p)) ?? null;
}

/** A picture file that the browser can draw, or null. */
export async function pictureOf(path: string, caption: string | null = null): Promise<Picture | null> {
  const bytes = await api.readBinary(path);
  const image = await figureImage(path, bytes).catch(() => null);
  if (!image) return null;
  // A PDF figure's printed words help any model, and let one that can't see describe it.
  const found = path.toLowerCase().endsWith(".pdf") ? await pdfWords(bytes).catch(() => null) : null;
  return { path, image, caption, words: found && found.text.split(/\s+/).length >= 3 ? found.text : null, problems: found?.marks.length ? layoutProblems(found.marks, found.page) : null };
}

/** The figure's pictures that the browser can draw, in order. */
export async function picturesOf(graphics: Graphic[], main: string, mainText: string, files: string[], most = MOST_PICTURES): Promise<FigurePictures> {
  const out: FigurePictures = { pictures: [], more: 0, unreadable: null };
  for (const g of graphics) {
    const path = fileOf(g, main, mainText, files);
    if (!path) continue;
    if (out.pictures.length >= most) {
      out.more++;
      continue;
    }
    const picture = await pictureOf(path, g.caption);
    if (picture) out.pictures.push(picture);
    else out.unreadable ??= path;
  }
  return out;
}

/** The words printed in pictures, by picture when there are several. */
export function wordsIn(pictures: Picture[]): string | null {
  const withWords = pictures.map((p, i) => ({ p, i })).filter(({ p }) => p.words);
  return withWords.map(({ p, i }) => (pictures.length > 1 ? `Picture ${i + 1}: ${p.words}` : p.words)).join("\n") || null;
}

/** A drawing typeset on its own, as it's printed; null when TeX can't. */
export async function drawnPicture(latex: string, main: string, mainText: string): Promise<Picture | null> {
  const document = tableDocument(mainText, { float: null, setup: "" }, latex, true);
  if (!document) return null;
  try {
    const { pdf } = await api.typeset(main, app.engine, document);
    const page = pdf && (await croppedPage(pdf));
    if (!pdf || !page) return null;
    const found = await pdfWords(pdf).catch(() => null);
    return { path: main, image: await plainPicture(page.image, 1024), caption: null, words: found?.text || null, problems: found?.marks.length ? layoutProblems(found.marks, null) : null };
  } catch {
    return null;
  }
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
