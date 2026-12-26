import { beforeAll, describe, expect, it } from "vitest";
import { loadFormulas, type Formula } from "./formula";
import { answerPieces, readPaper, selected, startAt } from "./paper";
import { expand, macrosIn, sentences, speech } from "./speech";

let formula: Formula;
beforeAll(async () => {
  formula = await loadFormulas();
});
const say = (latex: string) => speech(latex, { formula });

describe("formulas in words", () => {
  it.each([
    ["x^2 + y^2", "x squared plus y squared"],
    [String.raw`\frac{a+b}{c}`, "the fraction with numerator a plus b and denominator c"],
    [String.raw`\hat{y}`, "y hat"],
    [String.raw`p(y|x)`, "p of y given x"],
    [String.raw`QK^T`, "Q K transpose"],
    [String.raw`x \in \mathbb{R}^{n \times d}`, "x in R n by d"],
    [String.raw`\|x\|_2`, "the 2 norm of x"],
    [String.raw`x \sim p`, "x follows p"],
    [String.raw`5\,\mathrm{ms}`, "5 ms"],
    [String.raw`85\%`, "85 percent"],
    [String.raw`f: X \to Y`, "f from X to Y"],
    [String.raw`\pm 0.3`, "plus or minus 0.3"],
    [String.raw`\binom{n}{k}`, "n choose k"],
    [String.raw`W^{(l)}`, "W superscript l"],
    [String.raw`\frac{QK^\top}{\sqrt{d}}`, "the fraction with numerator Q K transpose and denominator the square root of d"],
    [String.raw`\mathbb{E}_{x}[f]`, "the expected value over x of f"],
    [String.raw`\begin{align} a &= b \label{x} \\ c &= d \end{align}`, "2 lines. Line 1: a equals b. Line 2: c equals d"],
    [String.raw`|x|`, "the absolute value of x"],
  ])("%s", (latex, words) => expect(formula(latex)).toBe(words));
  it("gives nothing for a formula that's unfinished", () => expect(formula("\\frac{")).toBe(""));
});

describe("sentences", () => {
  const cut = (t: string) => sentences(t).map((s) => t.slice(s.from, s.to));
  it("ends at a full stop, not after a short form or in a number", () => {
    expect(cut("See Fig.~2 and Smith et al. We gain 3.5 points. Why? J. Doe knows.")).toEqual(["See Fig.~2 and Smith et al. We gain 3.5 points.", "Why?", "J. Doe knows."]);
  });
  it("keeps formulas and arguments whole, and ends at items and paragraphs", () => {
    expect(cut("Let $x. Y$ be \\emph{one. Two} here\n\nNext\n\\begin{itemize}\n\\item One\n\\item Two\n\\end{itemize}\nEnd")).toEqual(["Let $x. Y$ be \\emph{one. Two} here", "Next", "\\begin{itemize}", "\\item One", "\\item Two\n\\end{itemize}", "End"]);
  });
});

describe("LaTeX in words", () => {
  it.each([
    [String.raw`We use \textbf{two} models at $\alpha = 0.05$ (10\% of cases).`, "We use two models at alpha equals 0.05 (10% of cases)."],
    [String.raw`A gain\footnote{On one GPU.} of 3--5 points, $\sim 2\times$ faster.`, "A gain (footnote: On one GPU) of 3 to 5 points, about 2 times faster."],
    [String.raw`Written in \LaTeX{} at \url{https://www.example.org/a/b?c=1}.`, "Written in LaTeX at a link to example.org."],
    [String.raw`\begin{theorem}[Main] It holds.`, "Theorem, Main. It holds."],
    ["0.91 ± 0.02 in 2019-2021, p < 0.05", "0.91 plus or minus 0.02 in 2019 to 2021, p less than 0.05"],
    [String.raw`For all $\epsilon > 0$ (see Eq.~\eqref{a}) it costs \$2.50---cheap.`, "For all epsilon greater than 0 (see Eq. (unknown)) it costs 2.50 dollars, cheap."],
    ["on 2024-05-17", "on 2024-05-17"],
  ])("%s", (latex, words) => expect(say(latex)).toBe(words));
  it("reads what the project's own commands stand for", () => {
    const macros = macrosIn([String.raw`\newcommand{\ours}{FastNet\xspace} \newcommand\vect[1]{\mathbf{#1}} % \newcommand{\no}{x}
\DeclareMathOperator{\soft}{softmax} \def\half{\frac{1}{2}}`]);
    expect([...macros.keys()]).toEqual(["ours", "vect", "soft", "half"]);
    expect(speech(String.raw`\ours is $\soft(\vect{x})$ by $\half$.`, { macros, formula })).toBe("FastNet is softmax of bold x by one half.");
    expect(expand("\\loop", new Map([["loop", { args: 0, body: "\\loop" }]]))).toBe("\\loop");
  });
});

const main = String.raw`\documentclass{article}
\newcommand{\ours}{FastNet}
\title{A Paper}
\begin{document}
\maketitle
\begin{abstract}
We present \ours. It is fast. % not this
\end{abstract}
\section{Method}\label{sec:m}
As Figure~\ref{fig:a} shows, $x^2$ grows.
It follows \cite{smith}. Then
\begin{equation}\label{eq:e} y = x^2 \end{equation}
ends.
\begin{figure}
\includegraphics[alt={A rising line}]{a.png}
\caption{Growth of $x$.}\label{fig:a}
\end{figure}
\subsection{Results}
\begin{table}\caption{Scores}
\begin{tabular}{lcc} Method & Acc & Time \\ Ours & 91 & 3 \\ Base & 80 & \\ \end{tabular}\end{table}
\input{end}
\end{document}
`;
const files = { "main.tex": main, "end.tex": "The end of $n$ tests.\n", "refs.bib": "@article{smith, author={Smith, A}, year={2020}, title={T}}", "old.tex": "Old words here." };

describe("the paper", () => {
  const texts = (from: string | null = "main.tex") => readPaper(files, "main.tex", from).map((p) => p.text(formula));
  it("is read in printed order, with captions, descriptions and tables", () => {
    expect(texts()).toEqual([
      "We present FastNet.", "It is fast.", "Section 1. Method.", "As Figure 1 shows, x squared grows.", "It follows (Smith 2020).", "Then",
      "Equation 1: y equals x squared.", "ends.", "Figure 1. Growth of x. Description: A rising line.", "Section 1.1. Results.",
      "Table 1. Scores.", "2 rows and 3 columns.", "Ours. Acc: 91, Time: 3.", "Base. Acc: 80.", "The end of n tests.",
    ].map((t) => t));
  });
  it("knows where each sentence is", () => {
    const pieces = readPaper(files, "main.tex", "main.tex");
    for (const p of pieces) expect(files[p.place!.file as "main.tex"].slice(p.place!.from, p.place!.to)).toBe(p.place!.source);
    expect(pieces.slice(0, 5).map((p) => p.place!.source)).toEqual(["We present \\ours.", "It is fast.", "\\section{Method}\\label{sec:m}", "As Figure~\\ref{fig:a} shows, $x^2$ grows.", "It follows \\cite{smith}."]);
  });
  it("marks the words after a run-in heading", () => {
    const source = "\\documentclass{article}\n\\begin{document}\n\\paragraph{Setup.} We train it. % why\nThen more.\n\\end{document}";
    expect(readPaper({ "m.tex": source }, "m.tex", "m.tex").map((p) => p.place!.source)).toEqual(["{Setup.", "We train it.", "Then more."]);
  });
  it("begins at the cursor, and reads a file outside the paper by itself", () => {
    const pieces = readPaper(files, "main.tex", "main.tex");
    const at = (words: string) => pieces[startAt(pieces, "main.tex", main.indexOf(words))].text(formula);
    expect(at("grows")).toBe("As Figure 1 shows, x squared grows.");
    expect(at("\\newcommand")).toBe("We present FastNet.");
    expect(at("\\caption{Growth")).toMatch(/^Figure 1/);
    expect(texts("old.tex")).toEqual(["Old words here."]);
  });
  it("reads only the selection", () => {
    const pieces = readPaper(files, "main.tex", "main.tex");
    const pick = (a: string, b: string) => selected(pieces, files, "main.tex", "main.tex", main.indexOf(a), main.indexOf(b) + b.length).map((p) => p.text(formula));
    expect(pick("It follows", "\\cite{smith}.")).toEqual(["It follows (Smith 2020)."]);
    expect(pick("$x^2$", "grows")).toEqual(["x squared grows"]);
    expect(pick("grows", "\\cite{smith}.")).toEqual(["grows.", "It follows (Smith 2020)."]);
    expect(pick("Growth", "$x$")).toEqual(["Growth of x"]);
  });
});

it("reads an answer without its Markdown", () => {
  expect(answerPieces("**Yes**, it's 95% [1]. The loss is $\\hat{y} - y$.\n\n- First\n- `b`\n\n```latex\nx\n```\n\n| A | B |\n|---|---|\n| q | 5 |").map((p) => p.text(formula)))
    .toEqual(["Yes, it's 95%.", "The loss is y hat minus y.", "First", "b", "x", "1 row and 2 columns.", "q. B: 5."]);
});

it.each([
  ["Add `\\usepackage{booktabs}` first, then `x_i`.", ["Add backslash usepackage booktabs first, then x underscore i."]],
  ["Use `\\usepackage{a,b}`.", ["Use backslash usepackage a, b."]],
  ["The loss is\n\\[\n E = mc^2\n\\]\nand\n$$\nx^2\n$$", ["The loss is", "E equals m c squared", "and", "x squared"]],
  ["$$\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}$$", ["2 lines. Line 1: a equals b. Line 2: c equals d"]],
  ["It costs $5 and $10, or 50% of $x$.", ["It costs 5 dollars and 10 dollars, or 50% of x."]],
  ["1. **Load** it.\n2) _Compile_ again 🙂", ["1: Load it.", "2: Compile again"]],
  ["See [the docs](https://ctan.org/pkg/x) or https://ctan.org/pkg/a_b.", ["See the docs or a link to ctan.org."]],
  ["From 10^-3, with α = 0.5 and 5 μs.", ["From 10 to the negative 3 power, with alpha equals 0.5 and 5 microseconds."]],
  ["```latex\n\\usepackage{a}\n\\usepackage{b}\n```", ["A block of LaTeX, not read."]],
])("reads all that an answer says: %j", (markdown, said) => expect(answerPieces(markdown).map((p) => p.text(formula))).toEqual(said));
