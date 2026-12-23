import { describe, expect, it } from "vitest";
import {
  alignNumbers, clean, describeFit, findTables, fitChoices, headerRows, isClean, isTwoColumn, numberIn, packagesFor,
  replaceTable, sortProblem, sortRows, write, type Table,
} from "./table";
import { sameData } from "./arrange";

const NONE = { number: false, sort: null };
const table = (source: string): Table => {
  const found = findTables(source)[0];
  if (!found?.table) throw new Error(found?.problem ?? "no table");
  return found.table;
};
const cells = (t: Table) => t.rows.map((r) => r.cells);

const GRID = String.raw`\begin{table}[ht]
  \centering
  \caption{Results}
  \begin{tabular}{|l|c|c|}
    \hline
    Method & Accuracy & Time (ms) \\ \hline
    Ours & \textbf{0.95} & 12 \\ \hline
    Base \& co & 0.81 & 7 \\ \hline
    Old & 0.9 & 103 \\
    \hline
  \end{tabular}
\end{table}`;

describe("reading tables", () => {
  it("reads rows, rules, columns and the float around", () => {
    const t = table(GRID);
    expect(cells(t)[2]).toEqual(["Base \\& co", "0.81", "7"]);
    expect(t).toMatchObject({ bars: true, line: 4, endLine: 11, float: { env: "table" }, indent: "  " });
    expect(t.foot.rules.map((r) => r.text)).toEqual(["\\hline"]);
    expect(headerRows(t)).toBe(1);
  });

  it("expands repeated columns and keeps column arguments", () => {
    const t = table(String.raw`\begin{tabular}[t]{@{}l*{2}{>{\bfseries}c<{!}}p{3cm}@{}} a & b & c & d \end{tabular}`);
    expect(t.columns.map((c) => c.pre + c.type + c.args + c.post)).toEqual(["l", ">{\\bfseries}c<{!}", ">{\\bfseries}c<{!}", "p{3cm}"]);
    expect(write(t)).toContain(String.raw`\begin{tabular}[t]{@{}l >{\bfseries}c<{!} >{\bfseries}c<{!} p{3cm}@{}}`);
  });

  it("doesn't split on & or \\\\ inside braces or nested tables", () => {
    const t = table(String.raw`\begin{tabular}{ll} {a & b} & \begin{tabular}{c} x \\ y \end{tabular} \\ c & d \\ \end{tabular}`);
    expect(cells(t)).toEqual([["{a & b}", String.raw`\begin{tabular}{c} x \\ y \end{tabular}`], ["c", "d"]]);
  });

  it("keeps comments and skips commented and verbatim tables", () => {
    const source = "% \\begin{tabular}{l} no \\end{tabular}\n\\begin{verbatim}\n\\begin{tabular}{l} no \\end{tabular}\n\\end{verbatim}\n\\begin{tabular}{ll}\n % first\n a & 5\\% \\\\ % why\n b &%\n c \\\\\n\\end{tabular}";
    expect(findTables(source)).toHaveLength(1);
    const t = table(source);
    expect(cells(t)).toEqual([["a", "5\\%"], ["b", "c"]]);
    expect(t.rows[0]).toMatchObject({ notes: ["% first"], tail: "% why" });
    expect(sameData(t, write(clean(t)), NONE)).toBe(true);
  });

  it("refuses what it can't follow, with a reason", () => {
    const why = (s: string) => findTables(s)[0].problem;
    expect(why(String.raw`\begin{tabular}{ll} a & b & c \\ \end{tabular}`)).toBe("row 1 has 3 cells, but the table has 2 columns");
    expect(why("\\begin{tabular}{ll} a % x\n & b \\\\ \\end{tabular}")).toMatch(/comment in the middle/);
    expect(why(String.raw`\begin{tabular}{l} \verb|a&b| \\ \end{tabular}`)).toMatch(/verb/);
    expect(why(String.raw`\newcommand{\x}[1]{\begin{tabular}{l} #1 \\ \end{tabular}}`)).toMatch(/definition/);
  });

  it("keeps vertical lines exactly when they aren't cleaned away", () => {
    expect(write(table(String.raw`\begin{tabular}{l|cc} a & b & c \\ \end{tabular}`))).toContain("{l|cc}");
  });

  it("notices a table that's already scaled", () => {
    expect(table("\\begin{table}\\resizebox{\\linewidth}{!}{%\n\\begin{tabular}{l} a \\\\ \\end{tabular}}\\end{table}").scaled).toBe(true);
    expect(table(GRID).scaled).toBe(false);
  });
});

describe("cleaning", () => {
  it("turns a grid into three rules", () => {
    const text = write(clean(table(GRID)));
    expect(text).not.toMatch(/\\hline|\|/);
    expect(text.match(/\\(top|mid|bottom)rule/g)).toEqual(["\\toprule", "\\midrule", "\\bottomrule"]);
    expect(packagesFor(text)).toEqual(["booktabs"]);
    expect(isClean(table(text))).toBe(true);
    expect(write(clean(table(`  ${text}`)))).toBe(text);
  });

  it("keeps the rules between groups", () => {
    const text = write(clean(table(String.raw`\begin{tabular}{lc} \hline A & B \\ \hline a & 1 \\ b & 2 \\ \hline c & 3 \\ d & 4 \\ \hline \end{tabular}`)));
    expect(text.match(/\\midrule/g)).toHaveLength(2);
  });

  it("keeps lines under joined headers, and drops | in \\multicolumn", () => {
    const text = write(clean(table(String.raw`\begin{tabular}{|l|c|c|} \hline & \multicolumn{2}{c|}{Score} \\ \cline{2-3} M & a & b \\ \hline x & 1 & 2 \\ \hline y & 3 & 4 \\ \hline \end{tabular}`)));
    expect(text).toContain("\\cmidrule(lr){2-3}");
    expect(text).toContain("\\multicolumn{2}{c}{Score}");
    expect(text.match(/\\midrule/g)).toHaveLength(1);
  });

  it("splits a line that runs under several joined headers", () => {
    const text = write(clean(table(String.raw`\begin{tabular}{lcccc} & \multicolumn{2}{c}{A} & \multicolumn{2}{c}{B} \\ \cline{2-5} M & 1 & 2 & 3 & 4 \\ \hline x & 1 & 2 & 3 & 4 \\ \end{tabular}`)));
    expect(text).toContain("\\cmidrule(lr){2-3} \\cmidrule(lr){4-5}");
  });

  it("adds a rule under a header that had none, but not above numbers", () => {
    expect(write(clean(table(String.raw`\begin{tabular}{ll} Name & Age \\ Ann & 3 \\ Bo & 4 \\ \end{tabular}`)))).toContain("\\midrule");
    expect(write(clean(table(String.raw`\begin{tabular}{ll} Ann & 3 \\ Bo & 4 \\ \end{tabular}`)))).not.toContain("\\midrule");
  });
});

describe("numbers", () => {
  it("reads numbers through formatting", () => {
    expect(numberIn("\\textbf{0.95}")?.value).toBe(0.95);
    expect(numberIn("$-1,234.5$")).toMatchObject({ value: -1234.5, decimals: 1 });
    expect(numberIn("12.5\\%")?.value).toBe(12.5);
    expect(numberIn("v2")).toBeNull();
    expect(numberIn("007")?.plain).toBe(false);
  });

  it("aligns right with equal decimals, at the point otherwise", () => {
    const t = alignNumbers(table(String.raw`\begin{tabular}{lcc} M & Mean & N \\ a & 1.5 & 10 \\ b & 12.25 & 7 \\ c & -- & 100 \\ \end{tabular}`));
    expect(t.columns.map((c) => c.type + c.args)).toEqual(["l", "S[table-format=2.2]", "r"]);
    expect(cells(t)[0]).toEqual(["M", "{Mean}", "N"]);
    expect(cells(t)[3]).toEqual(["c", "{--}", "100"]);
  });

  it("leaves text columns, and mixed decimals it can't pass on safely", () => {
    const t = alignNumbers(table(GRID));
    expect(t.columns.map((c) => c.type)).toEqual(["l", "c", "r"]); // \textbf{0.95} and 0.9
  });
});

describe("reorganizing", () => {
  const T = String.raw`\begin{tabular}{lr} \toprule Name & N \\ \midrule b & 10 \\ a & 9 \\ c & -- \\ \midrule z & 2 \\ y & 1 \\ \bottomrule \end{tabular}`;
  const firsts = (t: Table) => cells(t).map((r) => r[0]).join("");

  it("sorts by number or text inside each group, empty last", () => {
    expect(firsts(sortRows(table(T), 1, false))).toBe("Nameabcyz");
    expect(firsts(sortRows(table(T), 1, true))).toBe("Namebaczy");
    expect(firsts(sortRows(table(T), 0, false))).toBe("Nameabcyz");
    expect(sortProblem(table(String.raw`\begin{tabular}{ll} A & B \\ \multirow{2}{*}{x} & 1 \\ & 2 \\ \end{tabular}`))).toMatch(/Joined/);
  });
});

describe("fitting", () => {
  it("wraps long text first, and offers both page columns last", () => {
    const t = table(String.raw`\begin{table}\begin{tabular}{ll} K & D \\ a & A long description of what this row is about \\ \end{tabular}\end{table}`);
    const fits = fitChoices(t, true);
    expect(fits[0]).toEqual({ wrap: [1] });
    expect(fits.at(-1)?.wide).toBe(true);
    expect(fitChoices(t, false).some((f) => f.wide)).toBe(false);
    const text = write(t, fits[0]);
    expect(text).toContain(String.raw`\begin{tabularx}{\linewidth}{l >{\raggedright\arraybackslash}X}`);
    expect(sameData(t, text, NONE)).toBe(true);
    expect(describeFit({ wide: true, tight: true })).toBe("Spans both columns, less space between columns");
  });

  it("puts space between wrapped rows, once", () => {
    const t = clean(table(String.raw`\begin{tabular}{ll} K & D \\ a & one \\ b & two \\ c & three \\ \end{tabular}`));
    const text = write(t, { wrap: [1] });
    expect(text.match(/\\addlinespace/g)).toHaveLength(2);
    expect(write(table(text)).match(/\\addlinespace/g)).toHaveLength(2);
  });

  it("keeps size changes in a group, and widens the float", () => {
    const t = table(GRID);
    const text = write(t, { tight: true, size: "small" });
    expect(text.startsWith("{\\small\\setlength{\\tabcolsep}{4pt}%\n  \\begin{tabular}")).toBe(true);
    const out = replaceTable(`a\n${GRID}\nb`, findTables(`a\n${GRID}\nb`)[0].table!, text, true);
    expect(out).toMatch(/^a\n\\begin\{table\*\}\[ht\]/);
    expect(out).toMatch(/\\end\{table\*\}\nb$/);
    expect(out).toContain("\\caption{Results}");
  });

  it("knows two-column classes", () => {
    expect(isTwoColumn("\\documentclass[conference]{IEEEtran}")).toBe(true);
    expect(isTwoColumn("\\documentclass[sigconf]{acmart}")).toBe(true);
    expect(isTwoColumn("%\\documentclass[twocolumn]{article}\n\\documentclass{article}")).toBe(false);
  });
});

describe("keeping the data", () => {
  it("notices lost, changed, moved or added cells", () => {
    const t = table(String.raw`\begin{tabular}{lr} a & 1 \\ b & 2 \\ \end{tabular}`);
    const check = (body: string, o: Parameters<typeof sameData>[2] = NONE) => sameData(t, String.raw`\begin{tabular}{lr} ${body} \end{tabular}`, o);
    expect(check(String.raw`a & 1 \\ b & 2 \\`)).toBe(true);
    expect(check(String.raw`a & 1 \\`)).toBe(false);
    expect(check(String.raw`a & 1 \\ b & 3 \\`)).toBe(false);
    expect(check(String.raw`b & 2 \\ a & 1 \\`)).toBe(false);
    const sort = { ...NONE, sort: { column: 0, descending: true } };
    expect(check(String.raw`b & 2 \\ a & 1 \\`, sort)).toBe(true);
    expect(check(String.raw`b & 1 \\ a & 2 \\`, sort)).toBe(false);
  });
});
