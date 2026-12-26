// LaTeX as text to read, for searching, for a model and for a screen reader: commands go,
// their words stay, references say what they point to, and simple symbols are written out.
import { uncommented } from "../tex/structure";

export interface Names {
  /** What a label is called in print: "Table 2". */
  label: (key: string) => string | undefined;
  /** What a bibliography key stands for: "Smith 2020". */
  cite: (key: string) => string | undefined;
}

const SYMBOLS: Record<string, string> = {
  pm: "±", times: "×", cdot: "·", leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈", sim: "~", infty: "∞", rightarrow: "→", to: "→", leftarrow: "←", ldots: "…", dots: "…", cdots: "…", textendash: "–", textemdash: "—", degree: "°", S: "§",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", omega: "ω", Delta: "Δ", Sigma: "Σ", Omega: "Ω", sum: "∑", prod: "∏", in: "∈", eta: "η", kappa: "κ", chi: "χ", psi: "ψ",
};

const symbols = (text: string) => text.replace(/\\([A-Za-z]+)(?![A-Za-z])(\s?)/g, (m, name: string, space: string) => (SYMBOLS[name] ? SYMBOLS[name] + space : m));

export function readable(latex: string, names?: Names): string {
  return latex
    .split("\n").map(uncommented).join("\n")
    .replace(/(?:\b(?:Figs?|Figures?|Tabs?|Tables?|Secs?|Sections?|Eqs?|Equations?|Chapters?|Appendix|Alg|Algorithms?|figure|table|section|equation|chapter)\.?[~\s]*)?(\()?\\(?:c|C|auto|eq|name|label|page|v)?c?ref\*?\s*\{([^{}]*)\}(\))?/g, (m, open: string | undefined, keys: string, close: string | undefined) => {
      // "(\ref{x})" loses its brackets; one that opened earlier keeps its own.
      const rest = close && !open ? close : "";
      const known = keys.split(",").map((k) => names?.label(k.trim())).filter(Boolean);
      return known.length ? known.join(" and ") + rest : m.replace(/\\[A-Za-z]+\*?\s*\{[^{}]*\}/, "(unknown)");
    })
    .replace(/[~\s]*\\([A-Za-z]*cite[A-Za-z]*)\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/g, (_m, command: string, keys: string) => {
      const known = keys.split(",").map((k) => names?.cite(k.trim()) ?? k.trim()).join("; ");
      return /^(?:nocite)$/.test(command) ? "" : /citet|textcite|citeauthor/.test(command) ? ` ${known}` : ` (${known})`;
    })
    .replace(/\\(?:label|vspace|hspace|setlength|includegraphics|bibliographystyle|bibliography|pagestyle|thispagestyle|centering|input|include)\*?\s*(?:\[[^\]]*\]\s*)*(?:\{[^{}]*\})*/g, " ")
    .replace(/\\item\s*(?:\[([^\]]*)\])?/g, (_m, name?: string) => `\n- ${name ? `${name}: ` : ""}`)
    .replace(/\\(?:begin|end)\s*\{[^{}]*\}(?:\[[^\]]*\])?/g, " ")
    .replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "($1)/($2)")
    .replace(/\\\\(?:\[[^\]]*\])?/g, " ")
    .replace(/\\[A-Za-z]+(?![A-Za-z])\s?/g, symbols)
    .replace(/\\[A-Za-z@]+\*?\s*(?:\[[^\]]*\])?/g, "")
    .replace(/\\([%&#_$ ,;:!{}])/g, (_m, c: string) => (/[,;:! ]/.test(c) ? " " : c === "{" || c === "}" ? "" : c))
    .replace(/(^|[^\\])\$/g, "$1").replace(/\\[()[\]]/g, "")
    .replace(/[{}]/g, "")
    .replace(/~/g, " ").replace(/---?/g, "–").replace(/``|''/g, '"')
    .replace(/[ \t]*\n[ \t]*(?!- )/g, " ").replace(/[ \t]+/g, " ")
    .replace(/ +([.,;:)])/g, "$1")
    .trim();
}
