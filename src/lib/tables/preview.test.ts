import { describe, expect, it } from "vitest";
import { overflow, tableDocument, withPackages } from "./preview";
import { findTables } from "./table";

const MAIN = "\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n\\begin{table}\\small\n\\begin{tabular}{l} a \\\\ \\end{tabular}\n\\end{table}\n\\end{document}\n";

describe("table previews", () => {
  it("adds only the packages that are missing", () => {
    expect(withPackages(MAIN, ["booktabs", "tabularx"], ["tabularx"])).toContain("\\usepackage{graphicx}\n\\usepackage{booktabs}\n\\begin{document}");
    expect(withPackages("\\documentclass{acmart}\n\\begin{document}", ["booktabs"], [])).not.toContain("usepackage");
    expect(withPackages("no preamble", ["booktabs"], [])).toBeNull();
  });

  it("typesets the table alone, with its float's size", () => {
    const t = findTables(MAIN)[0].table!;
    const doc = tableDocument(MAIN, t, "X$&X", false)!;
    expect(doc).toContain("\\noindent\\small\\relax\nX$&X\n\\end{document}");
    expect(doc).not.toContain("\\begin{table}");
    expect(tableDocument(MAIN, t, "X", true)).toContain("\\onecolumn");
  });

  it("reads the widest overflow from the log", () => {
    expect(overflow("ok")).toBe(0);
    expect(overflow("Overfull \\hbox (4.2pt too wide) in x\nOverfull \\hbox (31.05pt too wide)")).toBe(31.05);
    expect(overflow("Package tabularx Warning: X Columns too narrow (table too wide)")).toBe(Infinity);
  });
});
