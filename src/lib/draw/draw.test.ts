import { describe, expect, it } from "vitest";
import { layOut, spread, type Laid, type Placed } from "./layout";
import { arrange, boxSize, chartLatex, diagramLatex, drawnFloat, inWords, librariesFor, withLibraries, wrap } from "./latex";
import { drawPrompt, leftOut, numbersIn, readChart, readDiagram, readFree, type Chart, type Diagram } from "./plan";
import { escapesTex } from "./safe";

const r = String.raw;
const box = (id: string, more: object = {}) => ({ id, text: id, shape: "box", colour: "none", group: "", ...more });
const arrow = (from: string, to: string, label = "") => ({ from, to, label, dashed: false, both: false });
const diagram = (boxes: object[], arrows: object[], groups: object[] = [], direction = "auto"): Diagram => {
  const read = readDiagram(JSON.stringify({ direction, groups, boxes, arrows }));
  if (!read.plan) throw new Error(read.problem);
  return read.plan;
};
const chart = (type: string, series: object[], given: string, more: object = {}) =>
  readChart(JSON.stringify({ type, xlabel: "x", ylabel: "y", log: "none", from: 0, to: 0, series, ...more }), given);
const planned = (...a: Parameters<typeof chart>): Chart => {
  const read = chart(...a);
  if (!read.plan) throw new Error(read.problem);
  return read.plan;
};
const points = (...p: Array<[string, number]>) => p.map(([x, y]) => ({ x, y }));

/** No box on another, and no arrow through a box that isn't its own. */
function clean(laid: Laid): string[] {
  const wrong: string[] = [];
  const over = (a: Placed, b: Placed) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 0.01 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 0.01;
  laid.boxes.forEach((a, i) => laid.boxes.slice(i + 1).forEach((b) => over(a, b) && wrong.push(`${a.id} on ${b.id}`)));
  for (const route of laid.routes) {
    for (const b of laid.boxes.filter((x) => x.id !== route.arrow.from && x.id !== route.arrow.to)) {
      for (let i = 1; i < route.points.length; i++) {
        const [p, q] = [route.points[i - 1], route.points[i]];
        for (let t = 0; t <= 1; t += 0.02) {
          if (over({ id: "", x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y), w: 0, h: 0 }, b)) {
            wrong.push(`${route.arrow.from} to ${route.arrow.to} through ${b.id}`);
            break;
          }
        }
      }
    }
  }
  return [...new Set(wrong)];
}

describe("reading a diagram", () => {
  it("asks again about an arrow to nowhere, and when the JSON was cut", () => {
    expect(readDiagram(JSON.stringify({ boxes: [box("a")], groups: [], arrows: [arrow("a", "z")] })).problem).toContain('"z"');
    expect(readDiagram('{"boxes":[{"id":"a"').problem).toContain("JSON");
    expect(readDiagram('{"boxes":[]}').problem).toContain("no boxes");
  });
  it("takes out boxes that are only the words on arrows", () => {
    const d = diagram([box("Agent"), box("Environment"), box("Action"), box("State"), box("New reward")], [arrow("Agent", "Environment", "action"), arrow("Environment", "Agent", "state, reward")]);
    expect(d.boxes.map((b) => b.id)).toEqual(["Agent", "Environment"]);
  });
  it("turns an answer drawn as a box into a word on its arrow", () => {
    const d = diagram([box("q", { shape: "decision" }), box("y", { text: "Yes" }), box("go"), box("n", { text: "No" })], [arrow("q", "y"), arrow("y", "go")]);
    expect(d.boxes.map((b) => b.id)).toEqual(["q", "go"]);
    expect(d.arrows).toEqual([arrow("q", "go", "yes")]);
  });
  it("leaves out questions that nothing leads to", () => {
    expect(diagram([box("a"), box("b"), box("Uses", { shape: "decision" })], [arrow("a", "b")]).boxes).toHaveLength(2);
  });
  it("keeps a frame that nothing is in as a box, and drops arrows from a frame to its own box", () => {
    const d = diagram([box("a", { group: "f" })], [arrow("f", "a"), arrow("a", "g")], [{ id: "f", text: "F" }, { id: "g", text: "G" }]);
    expect(d.boxes.map((b) => b.id)).toEqual(["a", "g"]);
    expect(d.groups.map((g) => g.id)).toEqual(["f"]);
    expect(d.arrows).toHaveLength(1);
  });
});

describe("layout", () => {
  it("spreads things out as near to where they want to be as they fit", () => {
    expect(spread([0, 0], [1, 1], 1)).toEqual([-1, 1]);
    expect(spread([0, 10], [1, 1], 1)).toEqual([0, 10]);
  });
  const figures: Record<string, Diagram> = {
    loop: diagram(["a", "b", "c", "d"].map((x) => box(x)), [arrow("a", "b"), arrow("b", "c"), arrow("c", "d"), arrow("d", "b", "again")]),
    skips: diagram(["in", "att", "add", "ff", "add2", "out"].map((x) => box(x)), [arrow("in", "att"), arrow("att", "add"), arrow("in", "add"), arrow("add", "ff"), arrow("ff", "add2"), arrow("add", "add2"), arrow("add2", "out")]),
    frames: diagram(
      [box("web", { group: "c" }), box("phone", { group: "c" }), box("api", { group: "s" }), box("auth", { group: "s" }), box("work", { group: "s" }), box("db")],
      [arrow("web", "api"), arrow("phone", "api"), arrow("api", "auth"), arrow("api", "work"), arrow("work", "db"), arrow("api", "db", "reads")],
      [{ id: "c", text: "Client" }, { id: "s", text: "Server" }],
    ),
    alone: diagram([box("a"), box("b"), box("c")], []),
    itself: diagram([box("a"), box("b")], [arrow("a", "a", "wait"), arrow("a", "b")]),
  };
  for (const [name, d] of Object.entries(figures)) {
    for (const direction of ["right", "down"] as const) {
      it(`keeps boxes and arrows apart: ${name}, ${direction}`, () => {
        const laid = layOut(d, direction, boxSize, (t) => ({ w: t.length * 0.17, h: 0.4 }));
        expect(clean(laid)).toEqual([]);
        expect(laid.routes).toHaveLength(d.arrows.length);
        for (const g of laid.groups) {
          for (const b of laid.boxes) {
            const inside = Math.abs(b.x - g.x) < g.w / 2 && Math.abs(b.y - g.y) < g.h / 2;
            expect(inside).toBe(d.boxes.find((x) => x.id === b.id)!.group === g.id);
          }
        }
      });
    }
  }
  it("reads the way it's asked to, and turns when it's too wide for the page", () => {
    const row = (n: number, direction = "auto") => diagram(Array.from({ length: n }, (_, i) => box(`step ${i}`)), Array.from({ length: n - 1 }, (_, i) => arrow(`step ${i}`, `step ${i + 1}`)), [], direction);
    expect(arrange(row(3), 12).direction).toBe("right");
    expect(arrange(row(7), 12).direction).toBe("down");
    expect(arrange(row(7, "right"), 12).direction).toBe("right");
    expect(diagramLatex(row(7, "right"), 12)).toMatch(/scale=0\.\d+, transform shape/);
  });
});

describe("diagram LaTeX", () => {
  it("escapes text, keeps math and gives boxes names TikZ takes", () => {
    const tex = diagramLatex(diagram([box("a.b(1)", { text: "50% of A_1 & $x_1$" }), box("ab1", { colour: "blue" })], [arrow("a.b(1)", "ab1")]), 12);
    expect(tex).toContain(r`50\% of A\_1`);
    expect(tex).toContain("$x_1$");
    expect(tex).toContain("(ab1-2)");
    expect(tex).toContain("fill=blue!10");
  });
  it("breaks long text into even lines", () => {
    expect(wrap("Multi-head self attention")).toEqual(["Multi-head", "self attention"]);
    expect(wrap("$a + b + c$ d")).toEqual(["$a + b + c$ d"]);
  });
  it("loads the libraries that a drawing uses, after the packages", () => {
    const tex = diagramLatex(diagram([box("a", { shape: "decision" }), box("b")], [arrow("a", "b")]), 12);
    expect(librariesFor(tex)).toEqual(["arrows.meta", "shapes.geometric"]);
    const main = "\\documentclass{article}\n\\usepackage{tikz}\n\n\\begin{document}\n\\end{document}";
    expect(withLibraries(main, ["arrows.meta", "calc"], ["calc"], false).split("\n")[2]).toBe(r`\usetikzlibrary{arrows.meta}`);
    expect(withLibraries(main, ["calc"], ["calc"], false)).toBe(main);
  });
  it("says it in words", () => {
    expect(inWords(diagram([box("A"), box("B")], [arrow("A", "B", "data")]))).toBe("Diagram with 2 parts: A and B. Arrows: A to B (data).");
    expect(drawnFloat("x", "C", "fig:c", "Words.")).toContain("\\Description{Words.}");
  });
});

describe("charts", () => {
  it("takes only values that were given", () => {
    expect(chart("bar", [{ name: "", points: points(["A", 81.2], ["B", 90]) }], "A 81.2, B 84.5").problem).toContain("90");
    expect(chart("line", [], "it converges faster").problem).toContain("no values");
    expect(chart("line", [{ name: "s", points: points(["1", 2.1], ["2", 1.4], ["3", 0.9]) }], "epochs 1 to 3: 2.1, 1.4, 0.9").plan).toBeTruthy();
    expect(chart("line", [{ name: "s", points: points(["2.5", 2]) }], "2 at 3").problem).toContain("2.5");
  });
  it("reads numbers as people write them", () => {
    expect([...numbersIn("1,200 and −0.5, 1e-3; 10,20,30")]).toEqual(expect.arrayContaining([1200, -0.5, 0.001, 10, 20, 30]));
    expect(numbersIn("1-5").has(5)).toBe(true);
  });
  it("points out values that were left out", () => {
    const c = planned("bar", [{ name: "", points: points(["A", 1.5]) }], "A 1.5, B 2.5");
    expect(leftOut(c, "A 1.5, B 2.5")).toEqual([2.5]);
  });
  it("makes one set of bars of series with a bar each", () => {
    const c = planned("bar", [{ name: "A", points: points(["A", 1]) }, { name: "B", points: points(["B", 2]) }], "A 1 B 2");
    expect(c.series).toHaveLength(1);
    const tex = chartLatex(c);
    expect(tex).toContain("coordinates {(1,1) (2,2)}");
    expect(tex).toContain("xticklabels={{A},{B}}");
    expect(tex).toContain("ymin=0");
    expect(tex).not.toContain("legend");
  });
  it("prints values without rounding", () => {
    expect(chartLatex(planned("bar", [{ name: "", points: points(["A", 0.8125]) }], "0.8125"))).toContain("precision=4");
  });
  it("asks again when a point is given to two series, or its x is a name", () => {
    expect(chart("scatter", [{ name: "A", points: points(["1", 2]) }, { name: "B", points: points(["1", 2]) }], "1 2").problem).toContain('"B"');
    expect(chart("scatter", [{ name: "A", points: points(["A", 2]) }], "2").problem).toContain("number");
  });
  it("draws formulas, but nothing else that looks like one", () => {
    const c = planned("function", [{ name: "s", formula: "y = 1/(1+exp(-x))", points: [] }], "sigmoid", { from: -4, to: 4 });
    expect(chartLatex(c)).toContain("{1/(1+exp(-x))}");
    expect(chart("function", [{ name: "s", formula: r`\input{x}`, points: [] }], "").problem).toContain("formula");
  });
});

describe("a model's own TikZ", () => {
  it("takes the drawing out of the reply", () => {
    expect(readFree("Here:\n```latex\n\\begin{tikzpicture}\n\\draw (0,0);\n\\end{tikzpicture}\n```").plan).toBe("\\begin{tikzpicture}\n\\draw (0,0);\n\\end{tikzpicture}");
    expect(readFree("\\begin{tikzpicture}\n\\draw").problem).toContain("stopped");
  });
  it("refuses commands that reach outside the drawing", () => {
    for (const bad of [r`\input{/etc/passwd}`, r`\immediate\write18{ls}`, r`\openin5=x`, r`\addplot table {/etc/passwd.txt};`, r`\csname input\endcsname`, "^^5cinput"]) expect(escapesTex(bad), bad).toBeTruthy();
    for (const good of [r`\draw (0,0) -- (1,1);`, r`\node {Write to table};`, r`\addplot coordinates {(1,2)};`]) expect(escapesTex(good), good).toBeNull();
  });
});

describe("the question", () => {
  it("has the figure so far when something is to change", () => {
    const text = drawPrompt({ description: "A to B", change: { current: "{}", request: "blue" }, problem: "it was cut" });
    for (const part of ["A to B", "{}", "blue", "it was cut"]) expect(text).toContain(part);
  });
});
