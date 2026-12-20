// Autocomplete for LaTeX: commands after "\", environment names after
// \begin{ / \end{, labels inside \ref{...}, bibliography keys inside \cite{...},
// project files inside \input{...} and \includegraphics{...}, and package and
// class names inside \usepackage{...} and \documentclass{...}.
import {
  snippet,
  snippetCompletion,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";

export type CompletionKind = "command" | "environment" | "label" | "citation" | "file" | "image" | "bib" | "package" | "class";

export interface Trigger {
  kind: CompletionKind;
  /** Offset (within the inspected text) where the replaced word starts. */
  from: number;
  prefix: string;
}

const REF_COMMANDS = "ref|eqref|pageref|autoref|cref|Cref|nameref|vref|labelcref|cpageref";
const CITE_COMMANDS =
  "cite|citep|citet|citealp|citealt|citeauthor|citeyear|citeyearpar|parencite|textcite|autocite|footcite|fullcite|smartcite|nocite|Cite|Citep|Citet|Parencite|Textcite|Autocite";

/** Work out what, if anything, to complete given the text before the cursor on this line. */
export function findTrigger(before: string): Trigger | null {
  let m = /\\(?:begin|end)\{([A-Za-z*]*)$/.exec(before);
  if (m) return { kind: "environment", from: before.length - m[1].length, prefix: m[1] };

  m = new RegExp(`\\\\(?:${REF_COMMANDS})\\*?\\{([^{}]*,)?([^{},]*)$`).exec(before);
  if (m) return { kind: "label", from: before.length - m[2].length, prefix: m[2] };

  m = new RegExp(`\\\\(?:${CITE_COMMANDS})\\*?(?:\\[[^\\]]*\\]){0,2}\\{([^{}]*,)?\\s*([^{},\\s]*)$`).exec(before);
  if (m) return { kind: "citation", from: before.length - m[2].length, prefix: m[2] };

  m = /\\includegraphics\*?(?:\[[^\]]*\])?\{([^{}]*)$/.exec(before);
  if (m) return { kind: "image", from: before.length - m[1].length, prefix: m[1] };

  m = /\\(?:input|include|subfile|import\{[^}]*\})\{([^{}]*)$/.exec(before);
  if (m) return { kind: "file", from: before.length - m[1].length, prefix: m[1] };

  m = /\\(?:bibliography|addbibresource)(?:\[[^\]]*\])?\{([^{}]*,)?([^{},]*)$/.exec(before);
  if (m) return { kind: "bib", from: before.length - m[2].length, prefix: m[2] };

  m = /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{([^{}]*,)?\s*([^{},\s]*)$/.exec(before);
  if (m) return { kind: "package", from: before.length - m[2].length, prefix: m[2] };

  m = /\\documentclass(?:\[[^\]]*\])?\{([^{}]*)$/.exec(before);
  if (m) return { kind: "class", from: before.length - m[1].length, prefix: m[1] };

  m = /\\([A-Za-z]*)$/.exec(before);
  if (m) return { kind: "command", from: before.length - m[1].length - 1, prefix: m[1] };

  return null;
}

/** Kinds whose list should pop up as soon as the opening brace (or a comma) is typed. */
const OPENS_ON_BRACE: CompletionKind[] = ["environment", "label", "citation", "file", "image", "bib", "package", "class"];

// Commands with arguments insert a snippet with tab stops; ${} marks a stop.
// The third field is a short description shown next to the name.
const COMMANDS: Array<[string, string, string?]> = [
  // Structure
  ["part", "\\part{${title}}", "heading"],
  ["chapter", "\\chapter{${title}}", "heading"],
  ["section", "\\section{${title}}", "heading"],
  ["subsection", "\\subsection{${title}}", "heading"],
  ["subsubsection", "\\subsubsection{${title}}", "heading"],
  ["paragraph", "\\paragraph{${title}}", "heading"],
  ["subparagraph", "\\subparagraph{${title}}", "heading"],
  ["section*", "\\section*{${title}}", "unnumbered heading"],
  ["subsection*", "\\subsection*{${title}}", "unnumbered heading"],
  ["chapter*", "\\chapter*{${title}}", "unnumbered heading"],
  ["title", "\\title{${}}"],
  ["author", "\\author{${}}"],
  ["date", "\\date{${\\today}}"],
  ["thanks", "\\thanks{${}}"],
  ["documentclass", "\\documentclass{${}}", "document class"],
  ["usepackage", "\\usepackage{${}}", "load a package"],
  ["input", "\\input{${}}", "include a file"],
  ["include", "\\include{${}}", "include a chapter"],
  ["includeonly", "\\includeonly{${}}"],
  // Text
  ["textbf", "\\textbf{${}}", "bold"],
  ["textit", "\\textit{${}}", "italic"],
  ["emph", "\\emph{${}}", "emphasis"],
  ["texttt", "\\texttt{${}}", "monospace"],
  ["textsc", "\\textsc{${}}", "small caps"],
  ["textsf", "\\textsf{${}}", "sans serif"],
  ["textrm", "\\textrm{${}}", "roman"],
  ["textup", "\\textup{${}}", "upright"],
  ["textsl", "\\textsl{${}}", "slanted"],
  ["textmd", "\\textmd{${}}", "medium weight"],
  ["textnormal", "\\textnormal{${}}"],
  ["underline", "\\underline{${}}", "underline"],
  ["textsuperscript", "\\textsuperscript{${}}"],
  ["textsubscript", "\\textsubscript{${}}"],
  ["textcolor", "\\textcolor{${red}}{${text}}", "coloured text"],
  ["colorbox", "\\colorbox{${yellow}}{${text}}", "highlighted text"],
  ["fbox", "\\fbox{${}}", "framed box"],
  ["mbox", "\\mbox{${}}"],
  ["makebox", "\\makebox[${width}]{${text}}"],
  ["parbox", "\\parbox{${width}}{${text}}"],
  ["footnote", "\\footnote{${}}", "footnote"],
  ["footnotetext", "\\footnotetext{${}}"],
  ["marginpar", "\\marginpar{${}}"],
  ["enquote", "\\enquote{${}}", "quotation marks (csquotes)"],
  ["sout", "\\sout{${}}", "strike through (ulem)"],
  ["hl", "\\hl{${}}", "highlight (soul)"],
  ["todo", "\\todo{${}}", "note (todonotes)"],
  ["verb", "\\verb|${}|", "inline verbatim"],
  ["lstinline", "\\lstinline|${}|", "inline code"],
  ["hspace", "\\hspace{${1em}}", "horizontal space"],
  ["vspace", "\\vspace{${1em}}", "vertical space"],
  ["hspace*", "\\hspace*{${1em}}"],
  ["vspace*", "\\vspace*{${1em}}"],
  ["setlength", "\\setlength{${\\parindent}}{${0pt}}"],
  ["linespread", "\\linespread{${1.5}}"],
  ["fontsize", "\\fontsize{${12pt}}{${14pt}}\\selectfont"],
  ["item", "\\item ${}", "list item"],
  ["item[]", "\\item[${label}] ${}", "labelled list item"],
  // References and citations
  ["label", "\\label{${}}", "cross-reference target"],
  ["ref", "\\ref{${}}", "reference a label"],
  ["eqref", "\\eqref{${}}", "reference an equation"],
  ["pageref", "\\pageref{${}}", "page of a label"],
  ["autoref", "\\autoref{${}}", "reference with its name (hyperref)"],
  ["cref", "\\cref{${}}", "clever reference"],
  ["Cref", "\\Cref{${}}", "clever reference, capitalised"],
  ["nameref", "\\nameref{${}}", "reference by title"],
  ["cite", "\\cite{${}}", "citation"],
  ["citep", "\\citep{${}}", "citation in brackets (natbib)"],
  ["citet", "\\citet{${}}", "citation in text (natbib)"],
  ["citeauthor", "\\citeauthor{${}}"],
  ["citeyear", "\\citeyear{${}}"],
  ["parencite", "\\parencite{${}}", "citation in brackets (biblatex)"],
  ["textcite", "\\textcite{${}}", "citation in text (biblatex)"],
  ["autocite", "\\autocite{${}}", "citation (biblatex)"],
  ["footcite", "\\footcite{${}}", "citation as footnote"],
  ["nocite", "\\nocite{${*}}"],
  ["bibliography", "\\bibliography{${}}", "BibTeX file"],
  ["bibliographystyle", "\\bibliographystyle{${plain}}"],
  ["addbibresource", "\\addbibresource{${}}", "biblatex file"],
  ["printbibliography", "\\printbibliography"],
  ["href", "\\href{${url}}{${text}}", "link"],
  ["url", "\\url{${}}", "web address"],
  ["hyperref", "\\hyperref[${label}]{${text}}"],
  // Floats, figures and tables
  ["includegraphics", "\\includegraphics[width=${\\linewidth}]{${}}", "insert an image"],
  ["caption", "\\caption{${}}", "caption"],
  ["captionof", "\\captionof{${figure}}{${text}}"],
  ["subcaption", "\\subcaption{${}}"],
  ["centering", "\\centering"],
  ["multicolumn", "\\multicolumn{${2}}{${c}}{${text}}", "span table columns"],
  ["multirow", "\\multirow{${2}}{${*}}{${text}}", "span table rows"],
  ["cline", "\\cline{${1-2}}"],
  ["cmidrule", "\\cmidrule(lr){${1-2}}"],
  ["resizebox", "\\resizebox{${\\linewidth}}{${!}}{${}}"],
  ["scalebox", "\\scalebox{${0.8}}{${}}"],
  ["rotatebox", "\\rotatebox{${90}}{${}}"],
  ["listoffigures", "\\listoffigures"],
  ["listoftables", "\\listoftables"],
  // Math
  ["frac", "\\frac{${a}}{${b}}", "fraction"],
  ["dfrac", "\\dfrac{${a}}{${b}}", "display fraction"],
  ["tfrac", "\\tfrac{${a}}{${b}}", "small fraction"],
  ["binom", "\\binom{${n}}{${k}}", "binomial"],
  ["sqrt", "\\sqrt{${}}", "square root"],
  ["sqrt[]", "\\sqrt[${n}]{${}}", "n-th root"],
  ["sum", "\\sum_{${i=1}}^{${n}}", "sum"],
  ["prod", "\\prod_{${i=1}}^{${n}}", "product"],
  ["int", "\\int_{${a}}^{${b}}", "integral"],
  ["iint", "\\iint"],
  ["oint", "\\oint"],
  ["lim", "\\lim_{${x \\to \\infty}}", "limit"],
  ["max", "\\max_{${}}"],
  ["min", "\\min_{${}}"],
  ["sup", "\\sup_{${}}"],
  ["inf", "\\inf_{${}}"],
  ["mathbb", "\\mathbb{${R}}", "blackboard bold"],
  ["mathbf", "\\mathbf{${}}", "bold math"],
  ["mathrm", "\\mathrm{${}}", "upright math"],
  ["mathcal", "\\mathcal{${}}", "calligraphic"],
  ["mathfrak", "\\mathfrak{${}}", "fraktur"],
  ["mathsf", "\\mathsf{${}}"],
  ["mathit", "\\mathit{${}}"],
  ["boldsymbol", "\\boldsymbol{${}}", "bold symbol"],
  ["operatorname", "\\operatorname{${}}", "named operator"],
  ["text", "\\text{${}}", "text inside math"],
  ["hat", "\\hat{${}}"],
  ["widehat", "\\widehat{${}}"],
  ["bar", "\\bar{${}}"],
  ["overline", "\\overline{${}}"],
  ["underbrace", "\\underbrace{${}}_{${}}"],
  ["overbrace", "\\overbrace{${}}^{${}}"],
  ["vec", "\\vec{${}}", "vector arrow"],
  ["dot", "\\dot{${}}"],
  ["ddot", "\\ddot{${}}"],
  ["tilde", "\\tilde{${}}"],
  ["widetilde", "\\widetilde{${}}"],
  ["overset", "\\overset{${above}}{${}}"],
  ["underset", "\\underset{${below}}{${}}"],
  ["stackrel", "\\stackrel{${above}}{${}}"],
  ["left(", "\\left( ${} \\right)", "scaled parentheses"],
  ["left[", "\\left[ ${} \\right]", "scaled brackets"],
  ["left\\{", "\\left\\{ ${} \\right\\}", "scaled braces"],
  ["left|", "\\left| ${} \\right|", "scaled bars"],
  ["tag", "\\tag{${}}"],
  ["intertext", "\\intertext{${}}"],
  ["SI", "\\SI{${value}}{${unit}}", "number with unit (siunitx)"],
  ["si", "\\si{${unit}}", "unit (siunitx)"],
  ["num", "\\num{${}}", "formatted number (siunitx)"],
  ["qty", "\\qty{${value}}{${unit}}", "quantity (siunitx)"],
  ["unit", "\\unit{${}}", "unit (siunitx)"],
  // Definitions
  ["newcommand", "\\newcommand{\\\\${name}}[${0}]{${definition}}", "define a command"],
  ["renewcommand", "\\renewcommand{\\\\${name}}{${definition}}"],
  ["newenvironment", "\\newenvironment{${name}}{${begin}}{${end}}"],
  ["newtheorem", "\\newtheorem{${theorem}}{${Theorem}}"],
  ["DeclareMathOperator", "\\DeclareMathOperator{\\\\${name}}{${text}}"],
  ["setcounter", "\\setcounter{${counter}}{${0}}"],
  ["addtocounter", "\\addtocounter{${counter}}{${1}}"],
  ["newpage", "\\newpage"],
  // Beamer
  ["frametitle", "\\frametitle{${}}", "slide title"],
  ["framesubtitle", "\\framesubtitle{${}}"],
  ["usetheme", "\\usetheme{${Madrid}}", "slide theme"],
  ["usecolortheme", "\\usecolortheme{${}}"],
  ["only", "\\only<${2}>{${}}"],
  ["onslide", "\\onslide<${2-}>{${}}"],
  ["alert", "\\alert{${}}", "highlighted text"],
  ["titlepage", "\\titlepage"],
  // TikZ
  ["draw", "\\draw ${(0,0)} -- ${(1,1)};", "TikZ line"],
  ["node", "\\node at (${0,0}) {${text}};", "TikZ node"],
  ["fill", "\\fill[${gray}] ${(0,0)} rectangle ${(1,1)};"],
];

const PLAIN = [
  "maketitle", "tableofcontents", "newpage", "clearpage", "cleardoublepage", "pagebreak", "linebreak",
  "noindent", "indent", "par", "hline", "toprule", "midrule", "bottomrule", "today", "LaTeX", "TeX",
  "dots", "ldots", "cdots", "vdots", "ddots", "quad", "qquad", "hfill", "vfill", "smallskip", "medskip",
  "bigskip", "raggedright", "raggedleft", "appendix", "frontmatter", "mainmatter", "backmatter",
  "tiny", "scriptsize", "footnotesize", "small", "normalsize", "large", "Large", "LARGE", "huge", "Huge",
  "bfseries", "itshape", "ttfamily", "scshape", "sffamily", "rmfamily", "normalfont", "selectfont",
  "nonumber", "notag", "displaystyle", "textstyle", "limits", "nolimits", "pause", "and",
  // Greek
  "alpha", "beta", "gamma", "delta", "epsilon", "varepsilon", "zeta", "eta", "theta", "vartheta", "iota",
  "kappa", "lambda", "mu", "nu", "xi", "pi", "varpi", "rho", "varrho", "sigma", "varsigma", "tau",
  "upsilon", "phi", "varphi", "chi", "psi", "omega", "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi",
  "Sigma", "Upsilon", "Phi", "Psi", "Omega",
  // Symbols and relations
  "infty", "partial", "nabla", "times", "cdot", "div", "pm", "mp", "ast", "star", "circ", "bullet",
  "leq", "geq", "neq", "ll", "gg", "approx", "sim", "simeq", "cong", "equiv", "propto", "perp", "parallel",
  "in", "notin", "ni", "subset", "supset", "subseteq", "supseteq", "cup", "cap", "setminus", "emptyset",
  "varnothing", "forall", "exists", "nexists", "neg", "land", "lor", "implies", "iff", "therefore",
  "because", "rightarrow", "leftarrow", "leftrightarrow", "Rightarrow", "Leftarrow", "Leftrightarrow",
  "longrightarrow", "longleftarrow", "mapsto", "to", "uparrow", "downarrow", "hbar", "ell", "Re", "Im",
  "aleph", "angle", "degree", "prime", "langle", "rangle", "lfloor", "rfloor", "lceil", "rceil",
  "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh",
  "log", "ln", "exp", "det", "dim", "ker", "deg", "gcd", "arg", "Pr",
  "bigl", "bigr", "Bigl", "Bigr", "biggl", "biggr", "middle", "right",
];

const ENVIRONMENTS = [
  "document", "figure", "figure*", "table", "table*", "tabular", "tabularx", "longtable", "subfigure",
  "itemize", "enumerate", "description", "equation", "equation*", "align", "align*", "alignat",
  "gather", "gather*", "multline", "multline*", "flalign", "split", "cases", "dcases", "matrix",
  "pmatrix", "bmatrix", "Bmatrix", "vmatrix", "Vmatrix", "smallmatrix", "array", "subequations",
  "abstract", "center", "flushleft", "flushright", "quote", "quotation", "verse", "verbatim", "minipage",
  "theorem", "lemma", "proposition", "corollary", "definition", "example", "remark", "proof",
  "frame", "block", "alertblock", "exampleblock", "columns", "column", "itemize*", "thebibliography",
  "tikzpicture", "axis", "scope", "lstlisting", "minted", "algorithm", "algorithmic", "comment",
  "appendices", "titlepage", "wrapfigure", "multicols", "landscape", "small", "footnotesize",
];

const PACKAGES = [
  "amsmath", "amssymb", "amsthm", "mathtools", "graphicx", "xcolor", "hyperref", "cleveref", "geometry",
  "booktabs", "tabularx", "longtable", "multirow", "array", "caption", "subcaption", "float", "wrapfig",
  "natbib", "biblatex", "csquotes", "babel", "fontenc", "inputenc", "lmodern", "microtype", "fontspec",
  "siunitx", "tikz", "pgfplots", "listings", "minted", "algorithm", "algpseudocode", "algorithm2e",
  "enumitem", "fancyhdr", "titlesec", "tocloft", "setspace", "parskip", "url", "xurl", "todonotes",
  "soul", "ulem", "physics", "bm", "upgreek", "mhchem", "chemfig", "pdfpages", "appendix", "glossaries",
  "acronym", "multicol", "lipsum", "blindtext", "xspace", "etoolbox", "ifthen", "calc", "framed",
  "mdframed", "tcolorbox", "makecell", "threeparttable", "pdflscape", "rotating", "placeins", "afterpage",
];

const CLASSES = ["article", "report", "book", "letter", "beamer", "memoir", "scrartcl", "scrreprt", "scrbook", "amsart", "standalone", "IEEEtran", "llncs", "revtex4-2", "moderncv", "elsarticle"];

/** Accepting one of these leaves the cursor inside the braces, so the next list opens straight away. */
function reopen(view: EditorView) {
  setTimeout(() => startCompletion(view), 0);
}

function commandCompletion(label: string, template: string, detail?: string): Completion {
  const apply = snippet(template);
  const opensList = OPENS_ON_BRACE.includes(findTrigger(template.replace(/\$\{[^}]*\}.*$/s, ""))?.kind as CompletionKind);
  return {
    label: "\\" + label,
    detail,
    type: "function",
    apply: (view, completion, from, to) => {
      apply(view, completion, from, to);
      if (opensList) reopen(view);
    },
  };
}

const builtInCommands: Completion[] = [
  ...COMMANDS.map(([label, template, detail]) => commandCompletion(label, template, detail)),
  ...PLAIN.map((name) => ({ label: "\\" + name, type: "keyword" })),
  snippetCompletion("\\begin{${env}}\n\t${}\n\\end{${env}}", { label: "\\begin", detail: "environment", type: "function", boost: 1 }),
];
const builtInNames = new Set(builtInCommands.map((c) => c.label));

export interface ReferenceSource {
  labels: () => Array<{ key: string; file: string }>;
  citations: () => Array<{ key: string; title: string | null }>;
  macros?: () => Array<{ name: string; args: number; file: string }>;
  environments?: () => string[];
  /** Every file path in the project, relative to its root. */
  files?: () => string[];
}

/** The user's own \newcommand macros, with a tab stop for each argument. */
function macroCompletions(macros: Array<{ name: string; args: number; file: string }>): Completion[] {
  return macros
    .filter((m) => !builtInNames.has("\\" + m.name))
    .map((m) => {
      const args = Array.from({ length: m.args }, (_, i) => `{\${${i + 1}}}`).join("");
      const detail = `defined in ${m.file}`;
      return m.args
        ? snippetCompletion(`\\${m.name}${args}`, { label: "\\" + m.name, detail, type: "function", boost: 2 })
        : { label: "\\" + m.name, detail, type: "keyword", boost: 2 };
    });
}

const IMAGE = /\.(png|jpe?g|pdf|eps|svg|gif|bmp|tiff?)$/i;

/** Paths offered inside \input / \includegraphics / \bibliography; extensions are dropped where LaTeX adds them. */
export function pathOptions(kind: "file" | "image" | "bib", files: string[]): Completion[] {
  const pick =
    kind === "file" ? (p: string) => p.endsWith(".tex") : kind === "bib" ? (p: string) => p.endsWith(".bib") : (p: string) => IMAGE.test(p);
  return files.filter(pick).map((p) => {
    const insert = kind === "image" ? p : p.replace(/\.(tex|bib)$/, "");
    return { label: insert, detail: kind === "image" ? undefined : p, type: kind === "image" ? "image" : "file" };
  });
}

export function latexCompletions(refs: ReferenceSource) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);
    const trigger = findTrigger(before);
    if (!trigger) return null;
    if (trigger.kind === "command" && !trigger.prefix && !ctx.explicit && !before.endsWith("\\")) return null;
    const from = line.from + trigger.from;

    switch (trigger.kind) {
      case "command":
        return { from, options: [...macroCompletions(refs.macros?.() ?? []), ...builtInCommands], validFor: /^\\[A-Za-z(*[\\{|]*$/ };
      case "environment": {
        const own = (refs.environments?.() ?? []).filter((e) => !ENVIRONMENTS.includes(e));
        return {
          from,
          options: [...own.map((e) => ({ label: e, type: "type", detail: "yours", boost: 1 })), ...ENVIRONMENTS.map((e) => ({ label: e, type: "type" }))],
          validFor: /^[A-Za-z*]*$/,
        };
      }
      case "label":
        return { from, options: refs.labels().map((l) => ({ label: l.key, detail: l.file, type: "variable" })), validFor: /^[^{},]*$/ };
      case "citation":
        return {
          from,
          options: refs.citations().map((c) => ({ label: c.key, detail: c.title ?? undefined, type: "text" })),
          validFor: /^[^{},\s]*$/,
        };
      case "file":
      case "image":
      case "bib":
        return { from, options: pathOptions(trigger.kind, refs.files?.() ?? []), validFor: /^[^{},]*$/ };
      case "package":
        return { from, options: PACKAGES.map((p) => ({ label: p, type: "namespace" })), validFor: /^[A-Za-z0-9-]*$/ };
      case "class":
        return { from, options: CLASSES.map((c) => ({ label: c, type: "class" })), validFor: /^[A-Za-z0-9-]*$/ };
    }
  };
}

/** Opens the list when "{" or "," is typed somewhere a list makes sense, e.g. right after \ref{ or \cite{key, */
export const openOnBrace = EditorView.updateListener.of((u) => {
  if (!u.docChanged || !u.transactions.some((t) => t.isUserEvent("input.type"))) return;
  const head = u.state.selection.main.head;
  // closeBrackets inserts "{}" and leaves the cursor between them, so look just before it.
  const typed = u.state.sliceDoc(head - 1, head);
  if (typed !== "{" && typed !== ",") return;
  const line = u.state.doc.lineAt(head);
  const trigger = findTrigger(line.text.slice(0, head - line.from));
  if (trigger && OPENS_ON_BRACE.includes(trigger.kind)) startCompletion(u.view);
});
