import { describe, expect, it } from "vitest";
import { problemsIn } from "./problems";

const main = "\\documentclass{article}\n\\begin{document}\n\\begin{figure}\n\\includegraphics{a}\n\\caption{A}\n\\end{figure}\n\\nosuch\n\\end{document}\n";
const sources = { files: ["main.tex", "a.png"], texts: { "main.tex": main } };

describe("problemsIn", () => {
  it("names files by their place in the project, wherever TeX ran", () => {
    for (const path of ["./main.tex", "main.tex", "/p/.typetotex/trial/src/main.tex"]) {
      const [error] = problemsIn(`${path}:7: Undefined control sequence.\nl.7 \\nosuch\n`, "/p/.typetotex/trial/src", sources, "main.tex");
      expect(error).toMatchObject({ severity: "error", file: "main.tex", line: 7 });
    }
  });
  it("says which package an error is in", () => {
    const [error] = problemsIn("/usr/share/texlive/hyperref.sty:12: Oops.\n", "/p", sources, "main.tex");
    expect(error).toEqual({ severity: "error", file: null, line: null, message: "Oops. (in hyperref.sty)" });
  });
  it("points out figures without a description", () => {
    expect(problemsIn("", "/p", sources, "main.tex")).toMatchObject([{ severity: "warning", file: "main.tex", line: 3 }]);
  });
});
