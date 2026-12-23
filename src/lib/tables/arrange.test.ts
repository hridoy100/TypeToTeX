import { describe, expect, it } from "vitest";
import { change, gridOf, join, move, numberProblem, numberRows, sameData, sameWords, split, swap, swapProblem, type Area, type Edit, type Options } from "./arrange";
import { findTables, packagesFor, write, type Table } from "./table";

const r = String.raw;
const KEEP: Options = { across: "keep", down: "keep", titles: "keep", cells: "keep", space: "keep", number: false, sort: null };
const table = (source: string): Table => {
  const found = findTables(source)[0];
  if (!found?.table) throw new Error(found?.problem ?? "no table");
  return found.table;
};
const cells = (t: Table) => t.rows.map((x) => x.cells);
const at = (r1: number, c1: number, r2 = r1, c2 = c1): Area => ({ r1, c1, r2, c2 });
const done = (e: Edit): Table => {
  if (!e.table) throw new Error(e.problem);
  return e.table;
};
/** Read back what was written, as the app does. */
const again = (t: Table) => table(write(t));

const PLAIN = r`\begin{tabular}{|l|c|c|} \hline M & a & b \\ \hline x & 1 & 2 \\ \hline y & 3 & 4 \\ \hline \end{tabular}`;
const GROUPED = r`\begin{tabular}{lcccc} \toprule & \multicolumn{2}{c}{Acc} & \multicolumn{2}{c}{Lat} \\ \cmidrule(lr){2-3} \cmidrule(lr){4-5} M & a1 & a2 & l1 & l2 \\ \midrule x & 1 & 2 & 3 & 4 \\ y & 5 & 6 & 7 & 8 \\ \bottomrule \end{tabular}`;

describe("swapping", () => {
  it("turns rows into columns", () => {
    const t = swap(table(PLAIN));
    expect(cells(t)).toEqual([["M", "x", "y"], ["a", "1", "3"], ["b", "2", "4"]]);
    expect(t.columns).toHaveLength(3);
  });

  it("turns joined columns into joined rows, and back", () => {
    const t = swap(table(GROUPED));
    expect(gridOf(t).cells.find((c) => c.text === "Acc")).toMatchObject({ row: 1, col: 0, rows: 2, cols: 1 });
    const back = swap(again(t));
    expect(gridOf(back).cells.filter((c) => c.text).map((c) => [c.text, c.row, c.col, c.cols])).toEqual(
      gridOf(table(GROUPED)).cells.filter((c) => c.text).map((c) => [c.text, c.row, c.col, c.cols]));
  });

  it("makes a header of both rows when joined rows become joined titles", () => {
    const t = swap(done(join(table(r`\begin{tabular}{lll} S & M & A \\ \hline s & o & 1 \\ s & f & 2 \\ l & o & 3 \\ \end{tabular}`), at(1, 0, 2, 0))));
    expect(t.rows.findIndex((x, i) => i > 0 && x.rules.length)).toBe(2);
  });

  it("works with comments and tabularx, and keeps the comments", () => {
    const t = table("\\begin{tabularx}{\\linewidth}{lX}\n% note\na & 1 \\\\ % why\nb & 2 \\\\\n\\end{tabularx}");
    expect(swapProblem(t)).toBe("");
    expect(swap(t)).toMatchObject({ env: "tabular", width: null, foot: { notes: ["% note", "% why"] } });
    expect(sameWords(t, swap(t), [])).toBe(true);
  });

  it("says why it can't", () => {
    expect(swapProblem(table(r`\begin{tabular}{l} \rowcolor{red} a \\ b \\ \end{tabular}`))).toMatch(/colours/);
    expect(swapProblem(table(`\\begin{tabular}{l} ${"a \\\\ ".repeat(21)}\\end{tabular}`))).toMatch(/21 columns/);
  });
});

describe("moving", () => {
  it("moves a row, and leaves the lines where they are", () => {
    const t = done(move(table(PLAIN), at(1, 0), "rows", 1));
    expect(cells(t).map((x) => x[0])).toEqual(["M", "y", "x"]);
    expect(move(table(PLAIN), at(2, 0), "rows", 1).problem).toMatch(/last row/);
    expect(move(table(PLAIN), at(0, 0), "rows", 1).problem).toMatch(/header/i);
    expect(move(table(PLAIN), at(1, 0), "rows", -1).problem).toMatch(/first row/);
  });

  it("moves a column inside its group, and the whole group past another", () => {
    const inside = done(move(table(GROUPED), at(1, 1), "columns", 1));
    expect(cells(inside)[1]).toEqual(["M", "a2", "a1", "l1", "l2"]);
    const past = done(move(table(GROUPED), at(1, 2), "columns", 1));
    expect(cells(past)[1]).toEqual(["M", "l1", "l2", "a1", "a2"]);
    expect(cells(past)[0]).toEqual(["", r`\multicolumn{2}{c}{Lat}`, r`\multicolumn{2}{c}{Acc}`]);
    expect(past.rows[1].rules.map((x) => x.text)).toEqual([r`\cmidrule(lr){4-5}`, r`\cmidrule(lr){2-3}`]);
    expect(sameWords(table(GROUPED), past, [])).toBe(true);
  });

  it("keeps groups of different sizes whole", () => {
    const t = table(r`\begin{tabular}{ll} A & B \\ \hline \multirow{2}{*}{p} & 1 \\ & 2 \\ q & 3 \\ \end{tabular}`);
    const down = done(move(t, at(2, 1), "rows", 1)); // row 2 inside p: moves within? it's the group's last row
    expect(cells(down).map((x) => x[1])).toEqual(["B", "3", "1", "2"]);
    expect(gridOf(down).problem).toBe("");
  });
});

describe("joining and splitting", () => {
  it("joins across columns, with each text once", () => {
    const e = join(table(r`\begin{tabular}{|l|c|c|} \hline M & T & T \\ \hline x & 1 & 2 \\ \hline \end{tabular}`), at(0, 1, 0, 2));
    expect(cells(done(e))[0]).toEqual(["M", r`\multicolumn{2}{c|}{T}`]);
    expect(e).toMatchObject({ dropped: ["T"] });
  });

  it("joins rows without a package, or with \\multirow when it's loaded", () => {
    const t = table(PLAIN);
    const joined = done(join(t, at(1, 0, 2, 0)));
    const plain = write(joined);
    expect(plain).toContain(r`\smash{\raisebox{-0.5\normalbaselineskip}{x y}}`);
    expect(plain).toContain(r`\cline{2-3}`);
    expect(packagesFor(plain)).toEqual([]);
    expect(gridOf(table(plain)).cells.find((c) => c.col === 0 && c.row === 1)).toMatchObject({ rows: 2, text: "x y" });
    expect(sameWords(t, joined, [])).toBe(true);
    joined.multirow = true;
    expect(write(joined)).toContain(r`\multirow{2}{*}{x y}`);
    expect(packagesFor(write(joined))).toEqual(["multirow"]);
  });

  it("reads its joined rows back at any row height, with both ways joined", () => {
    const both = done(join(table(GROUPED), at(2, 3, 3, 4)));
    for (const space of ["keep", "roomy", "compact"] as const) {
      const t = again(change(both, { ...KEEP, space }));
      expect(gridOf(t).cells.find((c) => c.row === 2 && c.col === 3)).toMatchObject({ rows: 2, cols: 2, text: "3 4 7 8" });
      expect(gridOf(t).problem).toBe("");
    }
  });

  it("keeps lines only around joined rows when a grid is cleaned", () => {
    const grid = table(r`\begin{tabular}{|l|c|} \hline S & N \\ \hline a & 1 \\ \hline a & 2 \\ \hline b & 3 \\ \hline c & 4 \\ \hline \end{tabular}`);
    const t = change(done(join(grid, at(1, 0, 2, 0))), { ...KEEP, across: "few", down: "none" });
    expect(t.rows.map((x) => x.rules.map((y) => y.text).join())).toEqual([r`\toprule`, r`\midrule`, "", r`\midrule`, ""]);
  });

  it("splits again", () => {
    const joined = done(join(table(PLAIN), at(1, 1, 2, 2)));
    const t = done(split(joined, at(1, 1)));
    expect(cells(t)[1]).toEqual(["x", "1 2 3 4", ""]);
    expect(split(table(PLAIN), at(1, 1)).problem).not.toBe("");
  });

  it("doesn't join the header with the body", () => {
    expect(join(table(PLAIN), at(0, 0, 1, 0)).problem).toMatch(/header/);
  });
});

describe("numbering", () => {
  it("adds a first column, and moves the lines under headers along", () => {
    const t = numberRows(table(GROUPED));
    expect(cells(t).map((x) => x[0])).toEqual(["", "\\#", "1", "2"]);
    expect(t.rows[1].rules.map((x) => x.text)).toEqual([r`\cmidrule(lr){3-4}`, r`\cmidrule(lr){5-6}`]);
    expect(numberProblem(t)).toBe("Already numbered.");
    expect(numberProblem(table(r`\begin{tabular}{ll} N & A \\ \hline 1 & x \\ 2 & y \\ \end{tabular}`))).toBe("Already numbered.");
  });
  it("numbers rows in their sorted order", () => {
    const t = change(table(PLAIN), { ...KEEP, across: "few", number: true, sort: { column: 0, descending: true } });
    expect(cells(t).map((x) => x.slice(0, 2))).toEqual([["\\#", "M"], ["1", "y"], ["2", "x"]]);
  });
});

describe("lines, alignment and spacing", () => {
  const head = (t: Table) => write(t).split("\n").find((l) => l.includes("\\begin{tabular}"));
  it("sets vertical lines, in joined cells too", () => {
    const t = change(table(GROUPED), { ...KEEP, across: "few", down: "all" });
    expect(head(t)).toBe(r`\begin{tabular}{|l|c|c|c|c|}`);
    expect(cells(t)[0]).toEqual(["", r`\multicolumn{2}{c|}{Acc}`, r`\multicolumn{2}{c|}{Lat}`]);
    expect(write(t)).not.toMatch(/rule/);
    expect(write(t)).toContain(r`\cline{2-3} \cline{4-5}`);
    expect(head(change(t, { ...KEEP, down: "between" }))).toBe(r`\begin{tabular}{l|c|c|c|c}`);
    expect(head(change(t, { ...KEEP, down: "none" }))).toBe(r`\begin{tabular}{lcccc}`);
  });
  it("sets horizontal lines, leaving gaps for joined rows", () => {
    const joined = done(join(table(GROUPED), at(2, 0, 3, 0)));
    const t = change(joined, { ...KEEP, across: "all" });
    expect(t.rows.map((x) => x.rules.map((y) => y.text).join())).toEqual([r`\hline`, r`\cline{2-3},\cline{4-5}`, r`\hline`, r`\cline{2-5}`]);
    expect(write(change(t, { ...KEEP, across: "none" }))).not.toMatch(/\\[a-z]*(line|rule)(?![a-z])/);
  });
  it("centers titles without moving the cells", () => {
    const t = change(table(PLAIN), { ...KEEP, titles: "center" });
    expect(cells(t)[0]).toEqual([r`\multicolumn{1}{|c|}{M}`, "a", "b"]);
    expect(t.columns.map((c) => c.type)).toEqual(["l", "c", "c"]);
  });
  it("centers cells, wrapped columns included", () => {
    const t = change(table(r`\begin{tabular}{lp{3cm}} a & b \\ c & d \\ \end{tabular}`), { ...KEEP, cells: "center" });
    expect(head(t)).toBe(r`\begin{tabular}{c >{\centering\arraybackslash}p{3cm}}`);
    expect(packagesFor(write(t))).toEqual(["array"]);
  });
  it("replaces its own spacing instead of nesting it", () => {
    const roomy = write(change(table(PLAIN), { ...KEEP, space: "roomy" }));
    expect(roomy).toContain(r`{\setlength{\tabcolsep}{8pt}\renewcommand{\arraystretch}{1.3}%`);
    const compact = write(change(table(roomy), { ...KEEP, space: "compact" }));
    expect(compact.match(/tabcolsep/g)).toHaveLength(1);
    expect(table(compact).look).toMatchObject({ colsep: "4pt", stretch: "0.9" });
    expect(write(table(roomy))).toBe(roomy);
  });
});

it("keeps the data in every combination", () => {
  const pick = <T,>(...x: T[]) => x;
  const joined = write(done(join(table(GROUPED), at(2, 0, 3, 0))));
  let n = 0;
  for (const source of [
    PLAIN, GROUPED, joined,
    r`\begin{tabular}{l|cc} & 2021 & 2022 \\ \hline A & 1.5 & 10.25 \\ B & -- & 3 \\ C & & \\ \hline \end{tabular}`,
    r`\begin{tabular}{|c|c|} \hline \multicolumn{2}{|c|}{{T}} \\ \hline a & \cite{x} \\[2pt] \hline b & $x_1$ \\ \hline \end{tabular}`,
    r`\begin{tabularx}{\textwidth}{|X|r|} \hline a & 1 \\ \hline b & 2 \\ \hline \end{tabularx}`,
  ]) {
    const t = table(source);
    const original = JSON.stringify(t);
    for (const across of pick("keep", "few", "all", "none") as Options["across"][])
      for (const down of pick("keep", "none", "between", "all") as Options["down"][])
        for (const titles of pick("keep", "center") as Options["titles"][])
          for (const c of pick("keep", "numbers", "center", "left") as Options["cells"][])
            for (const space of pick("keep", "roomy") as Options["space"][])
              for (const number of [false, true])
                for (const sort of [null, { column: 1, descending: true }]) {
                  const o: Options = { across, down, titles, cells: c, space, number, sort };
                  if (!sameData(t, write(change(t, o)), o)) throw new Error(JSON.stringify([source, o, write(change(t, o))]));
                  n++;
                }
    expect(JSON.stringify(t)).toBe(original);
  }
  expect(n).toBe(6 * 4 * 4 * 2 * 4 * 2 * 2 * 2);
});
