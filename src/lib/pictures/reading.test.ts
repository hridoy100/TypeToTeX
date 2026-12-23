import { describe, expect, it } from "vitest";
import { cellText, equationLatex, equationProblem, figureFloat, freeLabel, insertAt, readEquation, readTable, tableFloat, tableLatex } from "./reading";

const r = String.raw;

describe("cellText", () => {
  it("escapes what LaTeX would trip on and keeps math", () => {
    expect(cellText("Loss_1 & 40%")).toBe(r`Loss\_1 \& 40\%`);
    expect(cellText("&&")).toBe(r`\&\&`);
    expect(cellText("0.91 ± 0.02")).toBe(r`0.91 $\pm$ 0.02`);
    expect(cellText("−0.5")).toBe("$-0.5$");
    expect(cellText("p &lt; 0.01")).toBe("p $<$ 0.01");
    expect(cellText("$x_1$ and a_b")).toBe(r`$x_1$ and a\_b`);
    expect(cellText("$5 and $6")).toBe(r`\$5 and \$6`);
    expect(cellText("{a}")).toBe(r`\{a\}`);
  });
  it("keeps bold and raised text, closing what the model left open", () => {
    expect(cellText("<b>0.95</b>")).toBe(r`\textbf{0.95}`);
    expect(cellText("**Ours**")).toBe(r`\textbf{Ours}`);
    expect(cellText("10<sup>3")).toBe(r`10\textsuperscript{3}`);
    expect(cellText("<span class=x>a</span></b>")).toBe("a");
    expect(cellText(r`\textbf{0.9}`)).toBe(r`\textbf{0.9}`);
  });
});

const HTML = `Here it is:
<table><thead><tr><th rowspan="2">Model</th><th colspan="2">Accuracy</th></tr><tr><th>2023</th><th>2024</th></tr></thead>
<tbody><tr><td>Ours</td><td><b>0.95</b></td><td>0.96</td></tr><tr><td>FIFO &amp; co</td><td>0.81</td><td>0.80</td></tr></tbody></table>`;

describe("readTable", () => {
  it("places joined cells and finds the titles", () => {
    const t = readTable(HTML)!;
    expect([t.rows, t.cols, t.head, t.notes]).toEqual([4, 3, 2, []]);
    expect(t.cells.find((c) => c.text === "2024")).toMatchObject({ row: 1, col: 2 });
  });
  it("writes it as LaTeX", () => {
    const text = tableLatex(readTable(HTML)!, true);
    expect(text).toContain(r`\multirow{2}{*}{Model}`);
    expect(text).toContain(r`\multicolumn{2}{c}{Accuracy}`);
    expect(text).toMatch(/\\cmidrule\(lr\)\{2-3\}/);
    expect(text).toContain(r`FIFO \& co`);
    expect(text).toMatch(/\\toprule[\s\S]*\\midrule[\s\S]*\\bottomrule/);
    expect(tableLatex(readTable(HTML)!, false)).not.toContain("multirow");
  });
  it("points out rows with cells missing and a reply that stops early", () => {
    const t = readTable("<table><tr><th>A</th><th>B</th></tr><tr><td>1</td></tr><tr><td>2</td><td>3")!;
    expect(t.notes).toHaveLength(2);
    expect(t.notes[0]).toMatch(/^Row 2 /);
    expect(t.cells).toHaveLength(6);
  });
  it("drops a column that every row only passes through", () => {
    const row = (a: string, b: string, c: string) => `<tr><td>${a}</td><td colspan="2">${b}</td><td>${c}</td></tr>`;
    const t = readTable(`<table>${row("Symbol", "Meaning", "Unit")}${row("Queue", "Frames waiting", "frames")}</table>`)!;
    expect([t.cols, t.notes]).toEqual([3, []]);
    expect(t.cells.find((c) => c.text === "Unit")).toMatchObject({ col: 2, cols: 1 });
    expect(t.cells.find((c) => c.text === "Meaning")).toMatchObject({ col: 1, cols: 1 });
    // One row that lacks a cell there may have lost it: that stays, with its note.
    const short = readTable(`<table>${row("a", "b", "c")}<tr><td>1</td></tr></table>`)!;
    expect([short.cols, short.notes.length]).toEqual([4, 1]);
  });
  it("takes Markdown and LaTeX too, and nothing else", () => {
    const md = readTable("| A | B |\n|---|---|\n| x | 1 |\n| y | 2 |")!;
    expect([md.rows, md.cols, md.head]).toEqual([3, 2, 1]);
    const tex = readTable(r`\begin{tabular}{lr} A & B \\ \hline \multicolumn{2}{c}{x} \\ \end{tabular}`)!;
    expect(tex.cells.at(-1)).toMatchObject({ cols: 2, text: "x" });
    expect(readTable("I can't see a table.")).toBeNull();
  });
  it("doesn't take a first row of numbers for titles", () => {
    expect(readTable("<table><tr><td>a</td><td>1.5</td></tr><tr><td>b</td><td>2.5</td></tr></table>")!.head).toBe(0);
  });
});

describe("readEquation", () => {
  it("takes the formula out of its wrapping", () => {
    for (const reply of ["E = mc^2", "$E = mc^2$", "\\[E = mc^2\\]", "```latex\n$$E = mc^2$$\n```", "\\begin{equation}\nE = mc^2 \\tag{3}\n\\end{equation}", "E = mc^2 \\quad (3)", "The formula is:\n\\[ E = mc^2 \\]"]) {
      expect(readEquation(reply)).toBe("E = mc^2");
    }
  });
  it("keeps several lines together", () => {
    expect(readEquation(r`\begin{align} a &= b \\ c &= d \end{align}`)).toBe(r`\begin{aligned} a &= b \\ c &= d \end{aligned}`);
    expect(readEquation("a &= b \\\\\nc &= d")).toMatch(/^\\begin\{aligned\}/);
    expect(readEquation(r`x = \begin{pmatrix} 1 \\ 2 \end{pmatrix}`)).toBe(r`x = \begin{pmatrix} 1 \\ 2 \end{pmatrix}`);
  });
  it("says what doesn't pair up", () => {
    expect(equationProblem(r`\frac{a}{b`)).toMatch(/missing/);
    expect(equationProblem("a}")).toMatch(/too many/);
    expect(equationProblem(r`\left( a`)).toMatch(/left/);
    expect(equationProblem(r`\{ a \leftarrow b`)).toBe("");
  });
});

describe("insertAt", () => {
  const doc = "\\begin{document}\nOne sentence here.\n\nTwo.\n\\end{document}\n";
  it("puts a float after the line, not in the sentence", () => {
    const { source, line } = insertAt(doc, doc.indexOf("sentence"), "FLOAT", true);
    expect(source).toBe("\\begin{document}\nOne sentence here.\n\nFLOAT\n\nTwo.\n\\end{document}\n");
    expect(line).toBe(4);
  });
  it("splits the sentence around an equation", () => {
    expect(insertAt("We have here.\n", 8, "EQ", false).source).toBe("We have\nEQ\nhere.\n");
    expect(insertAt("  a\n  \n  b\n", 6, "EQ", false).source).toBe("  a\n  EQ\n  b\n");
  });
  it("never lands in a comment or loses text", () => {
    expect(insertAt("a % note\nb", 6, "EQ", false).source).toBe("a % note\nEQ\nb");
    expect(insertAt("", 0, "X", true).source).toBe("X\n");
    for (let at = 0; at <= doc.length; at++) for (const float of [true, false]) {
      expect(insertAt(doc, at, "@", float).source.replace(/[@\s]/g, "")).toBe(doc.replace(/\s/g, ""));
    }
  });
});

it("wraps in floats with a free label", () => {
  expect(freeLabel("tab", r`Results on \textbf{all} five sets`, ["\\label{tab:results-on-all-five}"])).toBe("tab:results-on-all-five-2");
  expect(tableFloat("T", "", "")).toBe("\\begin{table}[t]\n  \\centering\n  \\caption{}\n  T\n\\end{table}");
  expect(figureFloat("figures/a.png", "C", "fig:c")).toContain("\\label{fig:c}");
  expect(equationLatex("a", false)).toBe("\\[\n  a\n\\]");
});
