import { describe, expect, it } from "vitest";
import { describeEdit, descriptionStyle, escapeLatex, figureNotes, findFigures, foldClassWarnings } from "./figures";

const acm = (...body: string[]) => ["\\documentclass[sigconf]{acmart}", "\\begin{document}", ...body, "\\end{document}"].join("\n");
const article = (...body: string[]) => ["\\documentclass{article}", "\\usepackage{graphicx}", "\\begin{document}", ...body, "\\end{document}"].join("\n");

describe("findFigures", () => {
  const source = acm(
    "\\begin{figure}[tbp]", // 3
    "  \\centering\\microtypesetup{expansion=false}",
    "  \\input{tikz/taxonomy.tikz}",
    "  \\caption{\\textbf{Taxonomy of the reviewed studies.} Each study is listed", // 6
    "    by first author and year.}", // 7
    "  % \\Description{an old one}",
    "  \\label{fig:taxonomy}",
    "\\end{figure}", // 10
    "",
    "\\begin{figure*}", // 12
    "  \\begin{subfigure}{0.4\\linewidth}\\includegraphics[width=\\linewidth]{fig/a.png}\\end{subfigure}",
    "  \\caption{Two.}",
    "  \\Description{Already described.}",
    "\\end{figure*}",
  );

  it("reads each figure's caption, label, inputs and description", () => {
    const [a, b] = findFigures(source);
    expect(a).toMatchObject({
      env: "figure", begin: 3, end: 10, captionEnd: 7, label: "fig:taxonomy", described: false,
      inputs: ["tikz/taxonomy.tikz"], graphics: [],
      caption: "\\textbf{Taxonomy of the reviewed studies.} Each study is listed by first author and year.",
    });
    expect(b).toMatchObject({ env: "figure*", begin: 12, described: true, graphics: [{ line: 13, path: "fig/a.png", alt: false }] });
  });

  it("tells a figure's own caption from those of its parts", () => {
    const [f, g] = findFigures(acm(
      "\\begin{figure}",
      "  \\begin{subfigure}{3cm}\\includegraphics{a}\\caption{Left.}\\label{fig:a}\\end{subfigure}",
      "  \\subfloat[Right.\\label{fig:b}]{\\includegraphics{b}}",
      "  \\subcaptionbox{Below}[3cm]{\\includegraphics{c}}",
      "  \\caption{All three.}\\label{fig:all}",
      "\\end{figure}",
      "\\begin{figure}\\includegraphics{d}\\caption{One.}\\end{figure}",
    ));
    expect(f).toMatchObject({ caption: "All three.", captionEnd: 7, label: "fig:all" });
    expect(f.graphics.map((x) => x.caption)).toEqual(["Left.", "Right.", "Below"]);
    expect(g.graphics[0].caption).toBeNull();
  });

  it("notes ACM figures without \\Description, ignoring a commented-out one", () => {
    expect(descriptionStyle(source)).toBe("description");
    expect(figureNotes({ "main.tex": source }, "main.tex")).toEqual([
      { severity: "warning", file: "main.tex", line: 3, message: "Figure fig:taxonomy has no description for screen-reader users." },
    ]);
  });

  it("outside ACM, notes images without alt= and leaves drawings alone (nothing to attach it to)", () => {
    const s = article(
      "\\begin{figure}", "\\includegraphics[width=3cm]{a.png}", "\\end{figure}",
      "\\begin{figure}", "\\includegraphics[alt={A cat.}]{b.png}", "\\end{figure}",
      "\\begin{figure}", "\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}", "\\end{figure}",
    );
    expect(descriptionStyle(s)).toBe("alt");
    expect(figureNotes({ "main.tex": s }, "main.tex").map((d) => d.line)).toEqual([4]);
    expect(findFigures(s)[2].tikz).toBe("\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}");
  });
});

describe("describeEdit", () => {
  it("puts \\Description after the whole caption, indented like it", () => {
    const s = acm("\\begin{figure}", "  \\centering", "  \\caption{A long", "    caption.}", "  \\label{x}", "\\end{figure}");
    const f = findFigures(s)[0];
    expect(describeEdit(s, f, "A tree with 5 boxes & 13 studies.", "description")).toEqual({
      start: 7, end: 6, original: [], replacement: ["  \\Description{A tree with 5 boxes \\& 13 studies.}"],
    });
  });

  it("adds alt= to the first image's options, or gives it options", () => {
    const s = article("\\begin{figure}", "  \\includegraphics[width=0.7\\linewidth]{fig/a.png}", "\\end{figure}");
    expect(describeEdit(s, findFigures(s)[0], "Bars rising left to right.", "alt")!.replacement).toEqual(["  \\includegraphics[width=0.7\\linewidth, alt={Bars rising left to right.}]{fig/a.png}"]);
    const t = article("\\begin{figure}", "\\includegraphics{fig/a.png}", "\\end{figure}");
    expect(describeEdit(t, findFigures(t)[0], "A cat.", "alt")!.replacement).toEqual(["\\includegraphics[alt={A cat.}]{fig/a.png}"]);
  });

  it("escapes what LaTeX would read as commands", () => {
    expect(escapeLatex("50% of C:\\data_1 {x} ~ ^ #1 $5")).toBe("50\\% of C:\\textbackslash{}data\\_1 \\{x\\} \\textasciitilde{} \\textasciicircum{} \\#1 \\$5");
  });
});

describe("foldClassWarnings", () => {
  it("drops the ACM class's own warnings about a figure that has a note", () => {
    const s = acm("\\begin{figure}", "\\caption{A.}", "\\end{figure}", "\\begin{figure}", "\\caption{B.}", "\\Description{B.}", "\\end{figure}");
    const notes = figureNotes({ "main.tex": s }, "main.tex");
    const found = [
      { severity: "warning" as const, file: "main.tex", line: 5, message: "A possible image without description" },
      { severity: "warning" as const, file: "main.tex", line: 20, message: "A possible image without description" },
      { severity: "warning" as const, file: null, line: null, message: "Some images may lack descriptions" },
      { severity: "warning" as const, file: "main.tex", line: 4, message: "Reference `x' undefined" },
    ];
    expect(foldClassWarnings(found, notes, { "main.tex": s }).map((d) => d.line)).toEqual([20, 4]);
  });
});
