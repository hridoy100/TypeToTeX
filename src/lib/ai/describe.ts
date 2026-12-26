// Asking a model for a figure's description: what it gets to see (the caption, how the text
// refers to the figure, and the image or the TikZ code that draws it) and how its answer is
// tidied before it goes into the document.
import type { Figure } from "../tex/figures";
import { uncommented } from "../tex/structure";

export const DESCRIBE_SYSTEM = `You write descriptions of figures in scientific papers for readers who can't see them: the alt text a screen reader reads aloud.
Say what kind of figure it is (diagram, plot, photo, chart, drawing), its main parts and how they relate, and what a sighted reader would take from it.
Rules:
- Plain sentences only: no LaTeX, no Markdown, no lists.
- 2 to 4 sentences, under 90 words.
- Don't start with "This figure", "The figure" or "An image of", and don't repeat the caption.
- Use only what you can see or read in what you are given. Never invent numbers, labels or trends.
- Don't spell out an abbreviation unless what you are given spells it out.
Reply with the description only.`;

/** LaTeX made readable: commands dropped, their text kept. */
export function plainText(latex: string): string {
  return latex
    .split("\n").map(uncommented).join(" ")
    .replace(/\\(cite[pt]?|citeauthor|citeyear)\s*(\[[^\]]*\])*\s*\{[^}]*\}/g, "")
    .replace(/\\(c|C|auto)?ref\s*\{[^}]*\}/g, "the figure")
    .replace(/\\(label|Description)\s*\{[^}]*\}/g, "")
    .replace(/\\[A-Za-z@]+\*?\s*(\[[^\]]*\])?/g, "")
    .replace(/[{}]/g, "")
    .replace(/~/g, " ")
    .replace(/\$([^$]*)\$/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
}

/** The same for what a model wrote: a % in it is a percent sign, not the start of a comment. */
export const plainReply = (text: string) => plainText(text.replace(/\\?%/g, "\u0001")).replace(/\u0001/g, "%");

/** Sentences of the documents that refer to the figure by its label, as plain text. */
export function mentions(texts: string[], label: string | null, most = 3): string[] {
  if (!label) return [];
  const ref = new RegExp(`\\\\(?:c|C|auto|page)?ref\\s*\\{${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\}`);
  const out: string[] = [];
  for (const text of texts) {
    // Without comments and without the figures and tables themselves, which aren't sentences.
    const body = text.split("\n").map(uncommented).join("\n").replace(/^[\s\S]*?\\begin\s*\{document\}/, "").replace(/\\begin\s*\{(figure|table)(\*?)\}[\s\S]*?\\end\s*\{\1\2\}/g, "\n\n");
    // Paragraphs, then sentences: a sentence ends at ". " before a capital or a new line.
    for (const paragraph of body.split(/\n\s*\n/)) {
      for (const sentence of paragraph.replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-Z\\])/)) {
        if (!ref.test(sentence)) continue;
        const plain = plainText(sentence);
        if (plain) out.push(plain.length > 300 ? `${plain.slice(0, 300)}…` : plain);
        if (out.length >= most) return out;
      }
    }
  }
  return out;
}

/** Longest drawing code sent: small models have room for about 4000 tokens. */
const MAX_CODE = 3500;

/** Longest list of a figure's printed words sent. */
const MAX_WORDS = 1500;

export interface Shown {
  /** The TikZ code that draws it. */
  drawing?: string | null;
  /** Whether its image is attached. */
  image?: boolean;
  /** How many pictures it's made of, when all are attached. */
  pictures?: number;
  /** The part of the figure to describe, when it's one of several. */
  part?: string | null;
  /** The words printed in it, from its PDF. */
  words?: string | null;
}

export function describePrompt(figure: Figure, said: string[], shown: Shown, previous?: string): string {
  const parts = [`Caption: ${figure.caption ? plainText(figure.caption) : "(none)"}`];
  if (said.length) parts.push("", "What the text says about it:", ...said.map((s) => `- ${s}`));
  if (shown.part) parts.push("", `The figure is made of several pictures. Describe only this one: ${plainText(shown.part)}`);
  if (shown.image) parts.push("", (shown.pictures ?? 1) > 1 ? `The figure's ${shown.pictures} pictures are attached, in order. Say what each one shows.` : "The figure's image is attached.");
  if (shown.words) {
    const words = shown.words.length > MAX_WORDS ? `${shown.words.slice(0, MAX_WORDS)} …` : shown.words;
    parts.push(
      "",
      shown.image
        ? `The words and numbers printed in the figure, read exactly from its PDF (| marks a line break). Use these exact values: where the image seems to show something else, these are right. ${words}`
        : `You can't see the figure, but these are the words printed in it, from its PDF, in reading order (| marks a line break). Work out from them what kind of figure it is and what it shows, and describe only what they and the caption support. Words can't show layout: don't say which axis a label is on, or where things are, unless the words make it plain. ${words}`,
    );
  }
  if (!shown.image && shown.drawing) {
    const code = shown.drawing.length > MAX_CODE ? `${shown.drawing.slice(0, MAX_CODE)}\n% … (cut)` : shown.drawing;
    parts.push(
      "",
      "The figure is drawn with this TikZ code. Describe the picture it draws, not the code. Mention only nodes, labels, lines and numbers that are in the code: add nothing that isn't there.",
      "```latex", code, "```",
    );
  }
  if (previous) parts.push("", `Your previous answer was not usable: ${previous}`);
  parts.push("", "Write the description.");
  return parts.join("\n");
}

/** The description from a reply, tidied: no fences, labels, quotes, Markdown or LaTeX. */
export function cleanDescription(reply: string): string {
  let text = reply
    .replace(/```[a-z]*\n?/gi, "")
    .replace(/^\s*(\*\*)?(description|alt text|alt)(\*\*)?\s*:\s*/i, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“'](.*)["”']$/, "$1");
  text = plainReply(text);
  // Long answers are cut at a sentence end, so the description stays brief.
  if (text.length > 600) {
    const cut = text.slice(0, 600);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("."));
    text = end > 200 ? cut.slice(0, end + 1) : `${cut.trim()}…`;
  }
  return text;
}

/** Numbers in a description: "2.1 ms", "2019", "40%". */
const NUMBER = /\d+(?:[.,]\d+)?/g;

/**
 * What a description states that nothing it was given supports, for figures whose words are
 * known: a number that isn't printed in the figure or said about it, or an abbreviation
 * spelled out when the paper doesn't spell it out. Null when there's nothing.
 */
export function unsupported(text: string, evidence: string): string | null {
  const known = new Set((evidence.match(NUMBER) ?? []).map((n) => n.replace(",", ".")));
  // Small counts ("three bars", "2 lines") are the model's own reading, not a figure's value.
  const made = [...new Set((text.match(NUMBER) ?? []).map((n) => n.replace(",", ".")))].filter((n) => !known.has(n) && !/^[0-9]$/.test(n));
  if (made.length) return `it gave numbers that aren't in the figure (${made.slice(0, 4).join(", ")}). Use only the numbers printed in it`;
  const plain = evidence.toLowerCase().replace(/\s+/g, " ");
  for (const m of text.matchAll(/\b([A-Z][A-Za-z]*[A-Z])\s*\(([^)]{4,})\)/g)) {
    if (!plain.includes(m[2].toLowerCase().trim())) return `it spelled out ${m[1]} as "${m[2]}", which the paper doesn't say. Leave abbreviations as they are`;
  }
  return null;
}

const AXIS = /\b[xy][- ]axis\b|\b(horizontal|vertical) axis\b/i;

/** For a description written from a figure's words without seeing it: layout it can't know. */
export function guessedLayout(text: string): string | null {
  return AXIS.test(text)
    ? "it said which axis things are on, which the words can't show. Name the values and labels without placing them on an axis"
    : null;
}

/** The description without its sentences that place things on an axis. */
export function withoutLayout(text: string): string {
  return text.split(/(?<=[.!?])\s+/).filter((s) => !AXIS.test(s)).join(" ").trim();
}

/** Why a cleaned description can't be used, or null if it can. */
export function unusable(text: string, figure: Figure): string | null {
  if (text.split(/\s+/).length < 12) return "it was too short. Write 2 to 4 full sentences";
  const sentences = text.toLowerCase().split(/(?<=[.!?])\s+/).map((s) => s.replace(/[^a-z0-9 ]/g, "").trim()).filter(Boolean);
  if (new Set(sentences).size < sentences.length) return "it said the same thing more than once. Say each thing once";
  const caption = figure.caption ? plainText(figure.caption).toLowerCase() : "";
  if (caption && text.toLowerCase() === caption) return "it repeated the caption. Describe what the figure shows instead";
  return null;
}
