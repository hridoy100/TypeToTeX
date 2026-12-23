// Word suggestions, without a model: the words of the project come first, the ones that
// usually follow what was just written before others, then common academic words.
import { uncommented } from "../tex/structure";
import { COMMON_PHRASES, VOCABULARY, similarTo } from "./vocabulary";

export interface Hint {
  word: string;
  /** Another word for the one typed, not a longer form of it. */
  similar: boolean;
}

const WORD = /[A-Za-zÀ-ɏ]+(?:[-'’][A-Za-zÀ-ɏ]+)*/g;
/** Too common to say anything about what follows. */
const LITTLE = new Set("a an the of in on at to for by with from as and or but is are was were be been it its this that these those we our has have can not".split(" "));

/** The stretches of running text in a LaTeX source: no commands, math, keys or file names. */
export function prose(source: string): string[] {
  return source
    .split("\n")
    .map((l) => (l.trim() ? uncommented(l) : ". "))
    .join("\n")
    .replace(/\\begin\{(equation|align|gather|multline|eqnarray|displaymath|math|tikzpicture|axis|lstlisting|verbatim|minted|algorithmic|algorithm)(\*?)\}[\s\S]*?\\end\{\1\2\}/g, " . ")
    .replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\$[^$\n]*(?:\n[^$\n]+)*\$|\\\([\s\S]*?\\\)/g, " ; ")
    .replace(/\\(?:[A-Za-z]*cite[A-Za-z]*|[A-Za-z]*ref|label|begin|end|includegraphics|input|include|usepackage|documentclass|bibliography(?:style)?|addbibresource|graphicspath|url|href|vspace|hspace|setlength|newcommand|renewcommand|def)\*?(?:\s*\[[^\]]*\])*(?:\s*\{[^{}]*\})*/g, (m) => (/^\\[A-Za-z]*(?:cite|ref)/.test(m) ? " " : " . "))
    .replace(/\\[A-Za-z@]+\*?(?:\[[^\]]*\])?|\\./g, " ; ")
    .split(/[^A-Za-zÀ-ɏ\s~'’-]+/);
}

const bump = (map: Map<string, Map<string, number>>, key: string, next: string) => {
  let m = map.get(key);
  if (!m) map.set(key, (m = new Map()));
  m.set(next, (m.get(next) ?? 0) + 1);
};

interface FileWords {
  text: string;
  /** By lower-case word: how often, and how it's written. */
  words: Map<string, { count: number; form: string }>;
  /** What followed the last word, or the last two. */
  after: Map<string, Map<string, number>>;
}

function readFile(text: string): FileWords {
  const words: FileWords["words"] = new Map();
  const after: FileWords["after"] = new Map();
  for (const part of prose(text)) {
    const found = part.match(WORD) ?? [];
    const lower = found.map((w) => w.toLowerCase());
    found.forEach((w, i) => {
      const plain = /^[^a-z]?[a-zß-ɏ'’-]*$/.test(w);
      // A sentence's first word is written with a capital only for being first.
      const form = plain && i === 0 ? lower[i] : w;
      const known = words.get(lower[i]);
      if (!known) words.set(lower[i], { count: 1, form });
      else {
        known.count++;
        if (form === lower[i]) known.form = form;
      }
      if (i) bump(after, lower[i - 1], lower[i]);
      if (i > 1) bump(after, `${lower[i - 2]} ${lower[i - 1]}`, lower[i]);
    });
  }
  return { text, words, after };
}

// What follows what, in common phrases: from anywhere in one for ranking; for a hint shown
// unasked, only from its start, once that says enough to tell the phrase.
const likely = new Map<string, Map<string, number>>();
const sure = new Map<string, Map<string, number>>();
for (const p of COMMON_PHRASES) {
  for (let i = 1; i < p.length; i++) {
    bump(likely, p[i - 1], p[i]);
    if (i > 1) bump(likely, `${p[i - 2]} ${p[i - 1]}`, p[i]);
    if (i > 2 || p.slice(0, i).some((w) => !LITTLE.has(w))) bump(sure, p.slice(0, i).join(" "), p[i]);
  }
}

/** The words just before the cursor, back to the last punctuation. */
function lastWords(before: string): string[] {
  return (/[A-Za-zÀ-ɏ\s~'’-]*$/.exec(before.slice(-160))![0].match(WORD) ?? []).map((w) => w.toLowerCase());
}

const ALWAYS_CAPITAL = /[A-Z].*[A-Z]|\d/;

export class WordIndex {
  private files = new Map<string, FileWords>();

  /** A file's current text. The word at `cursor` is still being typed, so it isn't learned. */
  setFile(path: string, text: string, cursor?: number) {
    if (this.files.get(path)?.text === text) return;
    let learned = text;
    if (cursor !== undefined) {
      const start = cursor - (/[\wÀ-ɏ'’-]*$/.exec(text.slice(0, cursor))![0].length);
      learned = `${text.slice(0, start)} ; ${text.slice(cursor).replace(/^[\wÀ-ɏ'’-]*/, "")}`;
    }
    this.files.set(path, { ...readFile(learned), text });
  }

  /** Forget every file but these. */
  keep(paths: Set<string>) {
    for (const p of this.files.keys()) if (!paths.has(p)) this.files.delete(p);
  }

  private following(key: string): Map<string, number> {
    const out = new Map<string, number>();
    for (const f of this.files.values()) for (const [w, n] of f.after.get(key) ?? []) out.set(w, (out.get(w) ?? 0) + n);
    return out;
  }

  /** How well each word fits after `context`. */
  private fits(context: string[]): Map<string, number> {
    const out = new Map<string, number>();
    const add = (m: Map<string, number> | undefined, weight: number) => {
      let total = 0;
      for (const n of m?.values() ?? []) total += n;
      for (const [w, n] of m ?? []) out.set(w, (out.get(w) ?? 0) + weight * (0.4 + (0.6 * n) / total));
    };
    const one = context.at(-1);
    if (!one) return out;
    const two = context.slice(-2).join(" ");
    add(this.following(one), 3.5);
    add(likely.get(one), 4);
    if (context.length > 1) {
      add(this.following(two), 5);
      add(likely.get(two), 5);
    }
    return out;
  }

  private form(word: string): string {
    if (VOCABULARY.has(word)) return word;
    let form = word;
    for (const f of this.files.values()) {
      const own = f.words.get(word);
      if (own?.form === word) return word;
      if (own) form = own.form;
    }
    return form;
  }

  /** Words that `typed` may become, best first; `before` is the text in front of it. */
  complete(typed: string, before: string, limit = 7): Hint[] {
    const start = typed.toLowerCase();
    const fits = this.fits(lastWords(before));
    const scores = new Map<string, number>();
    // One letter more isn't worth a look at a list.
    const suits = (w: string) => w.length >= start.length + 2 && w.startsWith(start);
    for (const [w, worth] of VOCABULARY) if (suits(w)) scores.set(w, 0.5 + 2 * worth);
    for (const f of this.files.values()) {
      for (const [w, { count }] of f.words) if (w.length > 3 && suits(w)) scores.set(w, (scores.get(w) ?? 0.5) + 0.7 + 1.1 * Math.log2(1 + count));
    }
    const capital = /^[A-ZÀ-Þ]/.test(typed);
    const dress = (w: string) => {
      const form = this.form(w);
      return capital && !ALWAYS_CAPITAL.test(form) ? form[0].toUpperCase() + form.slice(1) : form;
    };
    const longer = [...scores].map(([w, s]) => [w, s + (fits.get(w) ?? 0)] as const).sort((a, b) => b[1] - a[1] || a[0].length - b[0].length);
    const others = typed.length > 2 ? similarTo(start).slice(0, 4) : [];
    return [
      ...longer.slice(0, limit - Math.min(others.length, 3)).map(([w]) => ({ word: dress(w), similar: false })),
      ...others.map((w) => ({ word: dress(w), similar: true })),
    ];
  }

  /** Words that often come next, for a list asked for between words. */
  next(before: string, limit = 7): Hint[] {
    return [...this.fits(lastWords(before))].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([w]) => ({ word: this.form(w), similar: false }));
  }

  /** How the phrase goes on, a few words at most, when there's little doubt. */
  ahead(before: string): string | null {
    const context = lastWords(before);
    const out: string[] = [];
    while (out.length < 5) {
      const word = this.certain(context);
      if (!word) break;
      out.push(this.form(word));
      context.push(word);
    }
    return out.length ? out.join(" ") : null;
  }

  private certain(context: string[]): string | null {
    // What this project keeps writing comes before what others do.
    if (context.length > 1) {
      const two = context.slice(-2);
      if (two.some((w) => !LITTLE.has(w))) {
        const own = [...this.following(two.join(" "))].sort((a, b) => b[1] - a[1]);
        const total = own.reduce((n, [, c]) => n + c, 0);
        if (own.length && own[0][1] >= 3 && own[0][1] / total >= 0.7) return own[0][0];
      }
    }
    for (let n = Math.min(context.length, 9); n > 0; n--) {
      const known = sure.get(context.slice(-n).join(" "));
      if (known) return known.size === 1 ? [...known.keys()][0] : null;
    }
    return null;
  }
}
