// LaTeX as a person would read it out: sentences, formulas in words, "Figure 2" for a
// reference, and no commands.
import { readable, type Names } from "../project/readable";
import { group, type Formula } from "./formula";

export interface Macro { args: number; body: string }

/** The commands a project defines for itself, to read what they stand for. */
export function macrosIn(sources: string[]): Map<string, Macro> {
  const out = new Map<string, Macro>();
  for (const text of sources) {
    const plain = text.replace(/(^|[^\\])%.*$/gm, "$1");
    for (const m of plain.matchAll(/\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|DeclareMathOperator)\*?\s*(?:\{\s*\\([A-Za-z]+)\s*\}|\\([A-Za-z]+))\s*(?:\[(\d)\])?\s*(\[[^\]]*\])?\s*(?=\{)|\\def\s*\\([A-Za-z]+)\s*(?=\{)/g)) {
      const body = group(plain, m.index + m[0].length);
      // One with an optional argument has too many ways to be written.
      if (body === null || m[4]) continue;
      const name = m[1] ?? m[2] ?? m[5];
      out.set(name, { args: Number(m[3] ?? 0), body: m[0].startsWith("\\DeclareMathOperator") ? `\\operatorname{${body}}` : body });
    }
  }
  return out;
}

/** `text` with the project's own commands written out. */
export function expand(text: string, macros: Map<string, Macro>, depth = 4): string {
  if (!macros.size || !depth) return text;
  let out = "";
  let changed = false;
  for (let i = 0; i < text.length; ) {
    const m = text[i] === "\\" ? /^\\([A-Za-z]+)/.exec(text.slice(i, i + 60)) : null;
    const macro = m && macros.get(m[1]);
    if (!m || !macro) {
      const step = m ? m[0].length : text[i] === "\\" ? 2 : 1;
      out += text.slice(i, i + step);
      i += step;
      continue;
    }
    let at = i + m[0].length;
    const args: string[] = [];
    while (args.length < macro.args) {
      while (/\s/.test(text[at] ?? "")) at++;
      const arg = text[at] === "{" ? group(text, at) : (text[at] ?? null);
      if (arg === null) break;
      args.push(arg);
      at += arg.length + (text[at] === "{" ? 2 : 0);
    }
    const body = macro.body.replace(/\\xspace(?![A-Za-z])/g, "").replace(/#(\d)/g, (_m, n: string) => args[+n - 1] ?? "");
    // A command eats the space after it, unless {} follows.
    if (!macro.args && text.startsWith("{}", at)) at += 2;
    else if (!macro.args && !/\\xspace/.test(macro.body)) while (text[at] === " ") at++;
    out += body + (/\\[A-Za-z]+$/.test(body) && /[A-Za-z]/.test(text[at] ?? "") ? " " : "");
    i = at;
    changed = true;
  }
  return changed ? expand(out, macros, depth - 1) : out;
}

/** Formulas, or an escaped character, which begins none. */
const MATH = /\$\$([\s\S]*?)\$\$|\$((?:\\[\s\S]|[^$\\])*)\$|\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]|\\[\s\S]/g;

const SHORT = /(?:\b(?:Figs?|Tabs?|Secs?|Eqs?|Refs?|Chap|App|Alg|Thm|Def|Prop|Lem|Cor|No|Nos|vol|pp?|ed|eds|al|e\.g|i\.e|cf|vs|viz|ca|resp|approx|Dr|Prof|Mr|Mrs|Ms|St|Inc|Ltd|Jr|Sr|w\.r\.t|a\.k\.a|incl|esp)|(?:^|[\s~(])[A-Z])$/;

/** Where the sentences of LaTeX are; paragraphs, list items and environments end one too. */
export function sentences(latex: string): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  const formulas = [...latex.matchAll(MATH)].filter((m) => !/^\\[^([]/.test(m[0]));
  let from = 0;
  let depth = 0;
  const cut = (to: number) => {
    const piece = latex.slice(from, to);
    const lead = piece.length - piece.trimStart().length;
    if (piece.trim()) out.push({ from: from + lead, to: from + piece.trimEnd().length });
    from = to;
  };
  for (let i = 0; i < latex.length; i++) {
    if (formulas[0]?.index === i) {
      i += formulas.shift()![0].length - 1;
      continue;
    }
    const c = latex[i];
    if (c === "\\") {
      if (!depth && /^\\(?:item(?![A-Za-z])|begin\s*\{)/.test(latex.slice(i, i + 12))) cut(i);
      const end = !depth && /^\\end\s*\{[^{}]*\}/.exec(latex.slice(i, i + 60));
      if (end) {
        cut(i + end[0].length);
        i += end[0].length - 1;
      } else i++;
    } else if (c === "{") depth++;
    else if (c === "}") depth = Math.max(0, depth - 1);
    else if (c === "\n" && /^\n[ \t]*\n/.test(latex.slice(i, i + 80))) {
      cut(i);
      depth = 0;
    } else if (!depth && /[.!?]/.test(c)) {
      const close = /^[.!?]+['")\]]*/.exec(latex.slice(i, i + 12))![0].length;
      const next = /^\s+(\S)/.exec(latex.slice(i + close, i + close + 80));
      if (next && /[\p{Lu}\d\\$("'`[]/u.test(next[1]) && !(c === "." && SHORT.test(latex.slice(from, i)))) cut(i + close);
      i += close - 1;
    }
  }
  cut(latex.length);
  return out;
}

export const THEOREMS = "theorem|lemma|proposition|corollary|definition|remark|example|proof|claim|assumption|conjecture";
/** Marks a formula's place while the text around it is made readable. */
const HOLD = /\uE000(\d+)\uE001/g;

export interface Speaking {
  names?: Names;
  macros?: Map<string, Macro>;
  formula: Formula;
}

const GREEK: Record<string, string> = Object.fromEntries("α alpha β beta γ gamma δ delta ε epsilon ϵ epsilon ζ zeta η eta θ theta ϑ theta ι iota κ kappa λ lambda μ mu ν nu ξ xi π pi ρ rho σ sigma ς sigma τ tau υ upsilon φ phi ϕ phi χ chi ψ psi ω omega Γ Gamma Δ Delta Θ Theta Λ Lambda Ξ Xi Π Pi Σ Sigma Φ Phi Ψ Psi Ω Omega".split(" ").flatMap((w, i, all) => (i % 2 ? [] : [[w, all[i + 1]]])));

/** Symbols that voices skip or misread. */
export const symbols = (text: string) => text
  .replace(/[μµ](?=[msg]\b)([msg])/g, (_m, unit: string) => ` micro${{ m: "meters", s: "seconds", g: "grams" }[unit]}`)
  // A letter by itself, not a word in Greek.
  .replace(/(?<!\p{Script=Greek})\p{Script=Greek}(?!\p{Script=Greek})(?=(\w)?)/gu, (c, more?: string) => (GREEK[c] ? GREEK[c] + (more ? " " : "") : c))
  .replace(/\s*=\s*/g, " equals ")
  .replace(/(\d)\s*[–-]\s*(?=\d+(?:[.,]\d+)?(?![\d–-]))(?<![–-]\d+\s*[–-]\s*)/g, "$1 to ")
  .replace(/(\d)\s*–\s*(?=(?:Equation|Figure|Table|Section)\s)/g, "$1 to ")
  .replace(/\s*±\s*/g, " plus or minus ").replace(/(\d)\s*×(?!\s*\d)/g, "$1 times").replace(/\s*×\s*/g, " by ")
  .replace(/\s*≤\s*/g, " at most ").replace(/\s*≥\s*/g, " at least ").replace(/\s*≈\s*/g, " about ").replace(/\s*→\s*/g, " to ").replace(/(^|[\s(])~\s*(?=\d)/g, "$1about ")
  .replace(/\bp\s*<\s*/g, "p less than ").replace(/(^|\s)<\s*(?=\d)/g, "$1less than ").replace(/(^|\s)>\s*(?=\d)/g, "$1more than ")
  .replace(/(^|[\s(])[−-](?=\d)/g, "$1minus ").replace(/§\s*/g, "Section ")
  .replace(/\s+–\s+|—/g, ", ").replace(/\s+/g, " ").trim();

/** One sentence of LaTeX, in words. */
export function speech(latex: string, { names, macros = new Map(), formula }: Speaking): string {
  const held: string[] = [];
  const hold = (said: string) => ` \uE000${held.push(said) - 1}\uE001 `;
  let text = expand(latex, macros)
    .replace(/\\begin\s*\{(CCSXML|comment)\}[\s\S]*?(?:\\end\s*\{\1\}|$)/g, " ")
    .replace(MATH, (m, a?: string, b?: string, c?: string, d?: string) => {
      const math = a ?? b ?? c ?? d;
      if (math === undefined) return m;
      // The sentence's own punctuation, inside a displayed formula.
      const end = /[\s.,;]*$/.exec(math)![0];
      const own = math.slice(0, math.length - end.length);
      return hold(formula(own) || readable(own, names)) + end;
    })
    .replace(new RegExp(String.raw`\\begin\s*\{(${THEOREMS})\*?\}\s*(?:\[([^\]]*)\])?`, "gi"), (_m, kind: string, of?: string) => `${kind[0].toUpperCase()}${kind.slice(1).toLowerCase()}${of ? `, ${of}` : ""}. `)
    .replace(/\\(?:ccsdesc|thanks|vspace|hspace|begin\s*\{(?:minipage|tabular|multicols)\})\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}/g, " ")
    .replace(/\\S(?![A-Za-z])[\s~]*(?=\\[a-zA-Z]*ref)/g, "").replace(/\\S(?![A-Za-z])[\s~]*/g, "Section ")
    .replace(/\\\$\s*(\d[\d.,]*\d|\d)/g, "$1 dollars").replace(/---/g, ", ").replace(/\bs\.\\?\s?t\.(?:\\ )?/g, "such that ")
    .replace(/\\author\s*(?:\[[^\]]*\]\s*)?(?=\{)/g, ". By ").replace(/\\and(?![A-Za-z])/g, ", ")
    .replace(/\\href\s*\{[^{}]*\}\s*(?=\{)/g, "")
    .replace(/\\url\s*\{([^{}]*)\}/g, (_m, url: string) => `a link to ${url.replace(/^https?:\/\/(?:www\.)?/, "").split(/[/?#]/)[0]}`)
    .replace(/\\(?:La)?TeX(?![A-Za-z])(?:\{\})?/g, (m) => (m.startsWith("\\La") ? "LaTeX" : "TeX"))
    .replace(/\\(?:SI|qty)\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_m, n: string, unit: string) => `${n} ${unit.replace(/\\/g, " ")}`)
    .replace(/\\(?:num|qtyrange)\s*(?=\{)/g, "")
    .replace(/\\(?:underline|uline)\s*(?=\{)/g, "");
  for (let at; (at = text.search(/\\footnote\s*\{/)) >= 0; ) {
    const open = text.indexOf("{", at);
    const note = group(text, open);
    // One that is never closed: only the command goes.
    text = text.slice(0, at) + (note === null ? text.slice(open + 1) : ` (footnote: ${note.replace(/[.\s]+$/, "")}) ${text.slice(open + note.length + 2)}`);
  }
  return symbols(readable(text, names).replace(/^- /gm, "").replace(HOLD, (_m, n: string) => held[+n]))
    .replace(/\s+([.,;:?!)])/g, "$1").replace(/\(\s+/g, "(").replace(/([,;:])(?:\s*[,;:])+/g, "$1").replace(/(^|[^.])\.(?:\s*\.)(?!\.)/g, "$1.").replace(/^[.,;:\s]+/, "")
    // "For all $x > 0$", whose formula is said without knowing the words before it.
    .replace(/\b((?:for (?:all|any|every|some|each)|with) [^.,;]{1,30}?) is (greater|less) than\b/gi, "$1 $2 than").trim();
}

/** Whether there is anything in it to say. */
export const says = (text: string) => /[\p{L}\d]/u.test(text);
