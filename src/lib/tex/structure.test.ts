import { describe, expect, it } from "vitest";
import { closingLine, explainStructure, openingLine, parseProblem, problemMessage, structureProblems } from "./structure";

const doc = (...body: string[]) => ["\\documentclass{article}", "\\begin{document}", ...body, "\\end{document}"].join("\n");
const lineOf = (source: string, text: string, from = 0) => source.split("\n").findIndex((l, i) => i >= from && l.includes(text)) + 1;

describe("structureProblems", () => {
  // The case reported: \end{figure} removed, then a comment rule, a subsection and another figure.
  const missingEnd = doc(
    "\\begin{figure}[tbp]",
    "  \\centering\\microtypesetup{expansion=false}",
    "  \\input{tikz/taxonomy.tikz}",
    "  \\caption{\\textbf{Taxonomy.} Each study is listed by first author",
    "    and year, under the category that matches its main contribution.}",
    "  \\Description{A tree with a root.}",
    "  \\label{fig:taxonomy}",
    "",
    "% ---------------------------------------------------------------------",
    "\\subsection{Admission Control and Incremental Scheduling}",
    "\\label{sec:admission}",
    "A new stream needs a sequence of transmission windows.",
    "",
    "\\begin{figure}[!ht]",
    "  \\centering",
    "  \\includegraphics{fig/three-levels-of-change.png}",
    "  \\label{fig:scope}",
    "\\end{figure}",
  );

  it("finds the figure that's never closed, where a section starts inside it", () => {
    const [p, ...rest] = structureProblems(missingEnd);
    expect(rest).toEqual([]);
    expect(p).toMatchObject({ kind: "unclosed", env: "figure", line: 3, noticed: lineOf(missingEnd, "\\subsection") });
  });

  it("puts the missing \\end{figure} after the figure's last line, before the comment and section", () => {
    const p = structureProblems(missingEnd)[0];
    expect(closingLine(missingEnd, p.line, p.env, p.noticed)).toBe(lineOf(missingEnd, "\\label{fig:taxonomy}"));
  });

  it("finds a figure running into the next figure, and ends it at the paragraph after it", () => {
    const s = doc("\\begin{figure}", "  \\centering", "  \\caption{One.}", "", "Some text about it.", "", "\\begin{figure}", "  \\caption{Two.}", "\\end{figure}");
    const [p] = structureProblems(s);
    expect(p).toMatchObject({ env: "figure", line: 3, noticed: 9 });
    expect(closingLine(s, p.line, p.env, p.noticed)).toBe(5);
  });

  it("keeps blank lines between subfigures inside the figure", () => {
    const s = doc("\\begin{figure}", "  \\begin{subfigure}{0.4\\linewidth}", "    \\includegraphics{a}", "  \\end{subfigure}", "", "  \\hfill", "  \\caption{Two parts.}", "", "\\section{Next}");
    const [p] = structureProblems(s);
    expect(p).toMatchObject({ env: "figure", line: 3 });
    expect(closingLine(s, p.line, p.env, p.noticed)).toBe(9);
  });

  it("ends a list after its last item, keeping blank lines between items", () => {
    const s = doc("\\begin{itemize}", "  \\item One,", "  continued.", "", "  \\item Two.", "", "Then a paragraph.", "\\section{Next}");
    const [p] = structureProblems(s);
    expect(p).toMatchObject({ env: "itemize", line: 3, noticed: 10 });
    expect(closingLine(s, p.line, p.env, p.noticed)).toBe(7);
  });

  it("finds a nested list closed by the outer list's \\end", () => {
    const s = doc("\\begin{enumerate}", "  \\item A", "  \\begin{itemize}", "    \\item B", "\\end{enumerate}");
    expect(structureProblems(s)).toEqual([expect.objectContaining({ env: "itemize", line: 5, noticed: 7 })]);
    expect(closingLine(s, 5, "itemize", 7)).toBe(6);
  });

  it("finds an environment still open at \\end{document}", () => {
    const s = doc("\\begin{center}", "  Centered.", "", "More text.");
    const [p] = structureProblems(s);
    expect(p).toMatchObject({ env: "center", line: 3, noticed: 7 });
    expect(closingLine(s, p.line, p.env, p.noticed)).toBe(4);
  });

  it("leaves a misspelled \\begin or \\end to TeX, which reports it at the right line", () => {
    expect(structureProblems(doc("\\beign{center}", "Centred.", "\\end{center}"))).toEqual([]);
    expect(structureProblems(doc("\\begin{figure}", "\\caption{A.}", "\\edn{figure}", "", "\\section{Next}"))).toEqual([]);
  });

  it("leaves a misnamed \\end to TeX, which reports it at the right line", () => {
    expect(structureProblems(doc("\\begin{itemize}", "\\item A", "\\end{enumerate}"))).toEqual([]);
  });

  it("ignores verbatim, comments, definitions and the preamble", () => {
    const s = [
      "\\documentclass{article}",
      "\\newcommand\\bfig{\\begin{figure}}",
      "\\begin{document}",
      "% \\begin{figure}",
      "\\newenvironment{wide}{\\begin{center}}{}",
      "\\begin{verbatim}",
      "\\begin{figure}",
      "\\end{verbatim}",
      "100\\% \\begin{center} x \\end{center}",
      "\\end{document}",
    ].join("\n");
    expect(structureProblems(s)).toEqual([]);
  });

  it("finds an \\end{figure} without its \\begin, which goes before the figure's first line", () => {
    const s = doc("Text.", "", "  \\centering", "  \\includegraphics{a}", "  \\caption{A.}", "\\end{figure}");
    const [p] = structureProblems(s);
    expect(p).toMatchObject({ kind: "unopened", env: "figure", line: 8 });
    expect(openingLine(s, p.line, p.env)).toBe(5);
  });
});

describe("messages", () => {
  it("round-trips the environment and the line where it showed", () => {
    const p = { kind: "unclosed" as const, env: "figure", line: 3, noticed: 12, reason: "a new section starts at line 12" };
    expect(problemMessage(p)).toBe("\\begin{figure} is never closed: a new section starts at line 12.");
    expect(parseProblem(problemMessage(p))).toEqual({ kind: "unclosed", env: "figure", noticed: 12 });
  });

  it("goes first in a failed build, and points TeX's own reports at it", () => {
    const s = doc("\\begin{figure}", "  \\caption{One.}", "", "\\begin{figure}", "  \\caption{Two.}", "\\end{figure}");
    const found = explainStructure([
      { severity: "error", file: "main.tex", line: 6, message: "Not in outer par mode." },
      { severity: "error", file: "main.tex", line: 9, message: "\\begin{figure} on input line 3 ended by \\end{document}." },
    ], { "main.tex": s });
    expect(found.map((d) => [d.line, d.message])).toEqual([
      [3, "\\begin{figure} is never closed: another figure starts at line 6."],
      [6, "Not in outer par mode. (because \\begin{figure} on line 3 is never closed)"],
    ]);
  });

  it("points errors the open figure causes further on at it", () => {
    const s = doc("\\begin{figure}", "  \\caption{One.}", "", "\\section{Next}", "Text.", "\\begin{figure}", "\\end{figure}");
    const found = explainStructure([
      { severity: "error", file: "main.tex", line: 8, message: "Not in outer par mode." },
      { severity: "error", file: "main.tex", line: 5, message: "Undefined control sequence." },
    ], { "main.tex": s });
    expect(found.map((d) => d.message)).toEqual([
      "\\begin{figure} is never closed: a new section starts at line 6.",
      "Not in outer par mode. (because \\begin{figure} on line 3 is never closed)",
      "Undefined control sequence.",
    ]);
  });

  it("adds nothing to a build without errors", () => {
    const s = doc("\\begin{figure}");
    expect(explainStructure([], { "main.tex": s })).toEqual([]);
  });
});
