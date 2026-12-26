// Text as the sounds Heart is made to say. misaki-js does the work: the dictionaries and
// rules that Heart's makers wrote for it, in JavaScript.
import { createEnglishG2P } from "misaki-js";

/** Names that no dictionary has, spelled as words that sound like them. */
const NAMES: Record<string, string> = { TypeToTeX: "type to tech", LaTeX: "lay tech", BibTeX: "bib tech", TeX: "tech", BERT: "Bert", ReLU: "ray loo", ResNet: "rez net", PyTorch: "pie torch", CIFAR: "see far", GitHub: "git hub" };
const NAMED = /\b(?:TypeToTeX|LaTeX|BibTeX|TeX|BERT|ReLU|ResNet|PyTorch|CIFAR|GitHub)\b/g;

/** Words run together, which are guessed wrongly unless they're taken apart. */
const JOINED: Array<[RegExp, string]> = [
  [/\bpretrain/gi, "pre-train"], [/\bfinetun/gi, "fine-tun"], [/\bdenois/gi, "de-nois"], [/\bbackprop/gi, "back prop"],
  [/\busepackage\b/g, "use package"], [/\bincludegraphics\b/g, "include graphics"], [/\bdocumentclass\b/g, "document class"], [/\b(top|mid|bottom)rule\b/g, "$1 rule"],
  [/\btext(bf|it|tt|sc)\b/g, "text $1"], [/\bmake(title|label)\b/g, "make $1"], [/\bamsmath\b/g, "AMS math"], [/\bhyperref\b/g, "hyper ref"], [/\baddbibresource\b/g, "add bib resource"],
];

/** Short forms that would be read as if they were words. */
const SHORT: Array<[RegExp, string]> = [[/\bvs\.?(?=\s)/g, "versus"], [/\bcf\.(?=\s)/g, "compare"]];

/** A key such as vaswani2017, of a source that isn't in the bibliography: its number would be lost. */
const KEY = /\b([a-z]{3,})(\d{4}[a-z]?)\b/gi;

/** The variable, not the article: "a plus b". */
const LETTER_A = /\b[Aa](?= (?:sub|squared|cubed|plus|minus|equals|times|over|prime|transpose|superscript|hat|bar|raised|to the \S+ power|is (?:less|greater))\b)/g;

export type Sounds = (text: string) => string;

export async function loadSounds(file: (name: string) => Promise<ArrayBuffer>): Promise<Sounds> {
  const json = async (name: string) => JSON.parse(new TextDecoder().decode(await file(name)));
  const sounds = await createEnglishG2P({ json, binary: file })("us");
  return (text) => {
    const plain = [...SHORT, ...JOINED].reduce((t, [short, long]) => t.replace(short, long), text);
    return sounds(plain.replace(NAMED, (n) => NAMES[n]).replace(KEY, "$1 $2").replace(LETTER_A, "eh"));
  };
}

/** About ten seconds: said in one go, and quick enough to work out. */
const PIECE = 160;
const LONGEST = 500;

/** Sounds in pieces, cut where a speaker would breathe. The first comes soonest, so it's the shortest. */
export function pieces(sounds: string): string[] {
  const out: string[] = [];
  let rest = sounds.trim();
  while (rest.length > PIECE * 1.5) {
    // After a mark near the wanted length, else between words.
    const marks = [...rest.slice(0, LONGEST).matchAll(/[;:,.!?—…]\s/g)].map((m) => m.index + 1).filter((i) => i > 40 && rest.length - i > 25);
    const near = (list: number[]) => list.reduce<number | null>((best, i) => (best === null || Math.abs(i - PIECE) < Math.abs(best - PIECE) ? i : best), null);
    let cut = near(marks);
    if (cut === null || cut > PIECE * 2) cut = near([...rest.slice(0, PIECE * 2).matchAll(/\s/g)].map((m) => m.index)) ?? PIECE * 2;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** The numbers the model knows sounds by, with a silence at each end. */
export const tokens = (sounds: string, known: Record<string, number>) => [0, ...[...sounds].map((c) => known[c]).filter((n) => n !== undefined), 0];
