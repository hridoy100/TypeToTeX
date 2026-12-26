import { describe, expect, it } from "vitest";
import { asksOfFigure, declines, extremes, figureAsked, figurePrompt, followsUp, isShown, leansOn, lookReport, markdownTable, mixedUp, spoken, taskOf, unprinted, withTables } from "./figureAsk";
import type { Passage } from "./map";
import { aboutHere, askPrompt, checkAnswer } from "./answer";
import { readProject } from "./map";
import { readable } from "./readable";
import { Search, stem, tableFacts } from "./search";

const FILES = {
  "main.tex": String.raw`\documentclass{article}
\title{Warm \emph{Pools}}
\begin{document}
\begin{abstract}
We keep containers warm.
\end{abstract}
\section{Introduction}\label{sec:intro}
Cold starts are slow~\cite{wang}. See Table~\ref{tab:lat}. % secret note
\input{parts/results}
\section{Conclusion}
Prediction helps, as Section~\ref{sec:intro} said.
\end{document}`,
  "parts/results.tex": String.raw`\section{Results}
\subsection{Latency}
AdaSched is 40\% faster, as \cref{tab:lat,fig:arch} show.

\begin{table}
\caption{Latency by scheduler}\label{tab:lat}
\begin{tabular}{lrr}
\toprule
Scheduler & p50 (ms) & p99 (ms) \\
\midrule
FIFO & 12.5 & 310 \\
Kraken & 10.1 & 240 \\
AdaSched & \textbf{9.8} & 186 \\
\bottomrule
\end{tabular}
\end{table}

\begin{figure}
\begin{tikzpicture}
\node (a) {Gateway}; \node (b) {Pool};
\end{tikzpicture}
\caption{How requests flow}\label{fig:arch}
\end{figure}

\begin{align}
a &= b \label{eq:one} \\
c &= d \label{eq:two}
\end{align}
Equation~\eqref{eq:two} follows.`,
  "refs.bib": "@article{wang, author={Wang, Liang and Li, Mei}, title={Peeking Behind}, year={2018}, journal={ATC}}\n@book{old, author={Ann Old}, title={Unused}, year=1999}",
};
const map = readProject(FILES, "main.tex");
const search = new Search(map);
const named = (start: string) => map.passages.find((p) => p.name.startsWith(start))!;

describe("project map", () => {
  it("follows \\input in printed order, with numbers and places", () => {
    expect(map.title).toBe("Warm Pools");
    expect(map.passages.filter((p) => p.kind === "text").map((p) => p.section)).toEqual(["Abstract", "1 Introduction", "2.1 Latency", "2.1 Latency", "3 Conclusion"]);
    expect(named("Table 1")).toMatchObject({ file: "parts/results.tex", line: 5, end: 16, label: "tab:lat" });
    expect(named("Figure 1").text).toContain("Gateway; Pool");
  });
  it("reads references as what they point to, without comments", () => {
    const intro = map.passages.find((p) => p.section === "1 Introduction")!;
    expect(intro.text).toBe("Cold starts are slow (Wang and Li 2018). See Table 1.");
    expect(map.passages.find((p) => p.text.startsWith("AdaSched is"))!.text).toBe("AdaSched is 40% faster, as Table 1 and Figure 1 show.");
    expect(map.passages.find((p) => p.text.includes("follows"))!.text).toBe("Equation 2 follows.");
    expect(map.passages.at(-3)!.text ?? "").not.toContain("secret");
  });
  it("gives an overview", () => {
    expect(map.passages[0].text).toMatch(/3 sections, 1 numbered figure, 1 numbered table, 1 numbered equation block and 2 references/);
    expect(map.passages[0].text).toMatch(/never cited: Old 1999/);
  });
  it("numbers by chapter in a report", () => {
    const m = readProject({ "a.tex": "\\documentclass{report}\n\\begin{document}\n\\chapter{One}\n\\chapter{Two}\n\\section{Deep}\nHello there.\n\\begin{table}\\caption{X}\n\\begin{tabular}{l}a\\\\b\\end{tabular}\n\\end{table}\n\\end{document}" }, "a.tex");
    expect(m.passages.map((p) => p.name)).toEqual(expect.arrayContaining(["2.1 Deep", "Table 2.1: X"]));
  });
  it("copes with nothing and with broken LaTeX", () => {
    expect(readProject({}, null).passages).toHaveLength(1);
    expect(() => readProject({ "a.tex": "\\begin{table}\n\\section{Un\n\\input{a}\n{{{" }, "a.tex")).not.toThrow();
  });
  it("makes LaTeX readable", () => {
    expect(readable("$0.95 \\pm 0.01$ and 5\\,ms, 10\\% of \\textbf{all}")).toBe("0.95 ± 0.01 and 5 ms, 10% of all");
  });
});

describe("search", () => {
  const top = (q: string, earlier = "") => search.find(q, earlier)[0]?.passage.name ?? null;
  it("finds places by words, forms and names", () => {
    expect([stem("reduces"), stem("reduced")]).toEqual([stem("reduce"), stem("reduce")]);
    expect(top("Which scheduler has the lowest p99 latency?")).toMatch(/^Table 1/);
    expect(top("What does table 1 say?")).toMatch(/^Table 1/);
    expect(top("What is in the figure about request flow?")).toMatch(/^Figure 1/);
    expect(top("How many figures are there?")).toBe("Project overview");
    expect(top("Who wrote Peeking Behind?")).toBe("Reference Wang and Li 2018");
    expect(top("quantum chemistry")).toBeNull();
  });
  it("says what a short document is about, without an abstract or an introduction", () => {
    const short = new Search(readProject({ "main.tex": "\\documentclass{article}\n\\begin{document}\n\\section{Setup}\nWe grow tomatoes under blue light.\n\\end{document}\n" }, "main.tex"));
    expect(short.gather("What is this document about?").map((p) => p.text).join()).toContain("tomatoes");
    expect(short.gather("Who won the election?")).toEqual([]);
  });
  it("follows references from the text to the table", () => {
    expect(search.gather("How slow are cold starts?").map((p) => p.name)).toEqual(expect.arrayContaining(["1 Introduction", "Table 1: Latency by scheduler"]));
  });
  it("works out a table's extremes and differences", () => {
    const facts = tableFacts(named("Table 1").tables![0], "Is AdaSched faster than FIFO at p99?");
    expect(facts.join("\n")).toContain("p99 (ms): highest is FIFO with 310, lowest is AdaSched with 186");
    expect(facts.join("\n")).toContain("FIFO has 310, AdaSched has 186, so FIFO is higher by 124");
    expect(facts.join("\n")).not.toContain("p50");
  });
});

describe("answers", () => {
  const given = search.gather("lowest p99 latency");
  const table = given.findIndex((p) => p.kind === "table") + 1;
  it("links statements to their places", () => {
    expect(askPrompt("lowest p99?", given)).toContain(`[${table}] Table 1: Latency by scheduler (parts/results.tex, line 5`);
    const a = checkAnswer("AdaSched has the lowest p99 latency, 186 ms.", "lowest p99?", given);
    expect(a.text).toBe(`AdaSched has the lowest p99 latency, 186 ms [${table}].`);
    expect(a.sources).toEqual([{ number: table, name: "Table 1: Latency by scheduler", file: "parts/results.tex", line: 5 }]);
    expect(a.unbacked).toEqual([]);
  });
  it("tidies source numbers and drops ones that don't exist", () => {
    expect(checkAnswer(`FIFO has 310 (source ${table}).`, "", given).text).toBe(`FIFO has 310 [${table}].`);
    expect(checkAnswer("Containers stay warm in pools [99].", "", given).text).not.toContain("99");
  });
  it("points out numbers from nowhere", () => {
    expect(checkAnswer(`AdaSched is at 77 ms [${table}].`, "", given).unbacked).toEqual(["77"]);
  });
  it("knows when the project has no answer", () => {
    expect(checkAnswer("The project doesn't say.", "", given)).toMatchObject({ absent: true, sources: [] });
    expect(checkAnswer("The dataset size is not mentioned in the sources [1].", "", given)).toMatchObject({ absent: true, sources: [] });
  });
  it("tells questions about the project from ones about the text at hand", () => {
    for (const q of ["What dataset did we use?", "Which method is fastest?", "What does Figure 2 show?"]) expect(aboutHere(q, false), q).toBe(false);
    for (const q of ["What could I improve here?", "How do I add a table?", "Rewrite this", "What should come next?"]) expect(aboutHere(q, false), q).toBe(true);
    expect(aboutHere("Why doesn't this compile?", true)).toBe(true);
  });
});

describe("figure questions", () => {
  const figure: Passage = { kind: "figure", file: "a.tex", line: 1, end: 5, name: "Figure 1: Speed of 4 nodes", section: "", text: "", refers: [], label: "fig:speed" };
  const facts = { image: true, words: "0 | 50 | 100", said: ["Speed doubles to 80."] };
  it("points out numbers that aren't printed anywhere", () => {
    expect(unprinted("About 67 at 4 nodes, up to 80 of 100.", figure, "How fast?", facts)).toEqual(["67"]);
  });
  it("reads whether the figure has the answer", () => {
    expect(["no: memory isn't measured", '"No"', "**no**: there is no such model"].map(isShown)).toEqual([false, false, false]);
    expect(["yes: the Ours line", "None of the bars", "Nodes axis", ""].map(isShown)).toEqual([true, true, true, true]);
  });
  it("knows an answer that only says the figure doesn't have it", () => {
    expect(["The figure doesn't show that.", "This chart does not show the memory use."].map(declines)).toEqual([true, true]);
    expect(["The figure doesn't show exact values, but it's about 44.", "The figure doesn't show that. It is 12.", "About 900 ms."].map(declines)).toEqual([false, false, false]);
  });
  it("knows what is asked for", () => {
    expect(["Make a table of its data", "Give me that as a table", "Check how it looks", "Does it look right?", "Are the labels readable?", "Describe it", "Describe Figure 2.", "Describe the trend of Ours", "What does the table say?"].map(taskOf))
      .toEqual(["table", "table", "looks", "looks", "looks", "describe", "describe", "answer", "answer"]);
  });
  it("knows a question that goes on about the same figure", () => {
    expect(["And the blue line?", "Which bar is highest?", "Why does it drop?", "Make a table of its data"].map(followsUp)).toEqual([true, true, true, true]);
    expect(["What dataset did we use?", "Shorten this paragraph", "How do I cite it in LaTeX?", "What is the paper about?"].map(followsUp)).toEqual([false, false, false, false]);
  });
  it("tells a request about a figure from one to write LaTeX", () => {
    expect(["Make a table of the data in Figure 1", "Create it as a table from Fig. 2", "Describe Figure 1"].map(asksOfFigure)).toEqual([true, true, true]);
    expect(["Make a table with three columns", "How do I make a table next to Figure 1?", "Write a caption for Figure 1"].map(asksOfFigure)).toEqual([false, false, false]);
  });
  it("knows a question that needs the one before it", () => {
    expect(["And the second?", "Why is that?", "And the green line?", "How does Ours end?"].map(leansOn)).toEqual([true, true, false, false]);
  });
  it("tells the model about each picture and what was said before", () => {
    const text = figurePrompt(figure, "And the second?", { image: true, words: null, said: [], parts: ["a.pdf: Speed", "b.png"], earlier: [{ question: "What is it?", answer: "Two charts." }] });
    expect(text).toMatch(/2 pictures, attached in this order[\s\S]*Picture 1: a\.pdf: Speed\nPicture 2: b\.png[\s\S]*They asked: What is it\?\nYou answered: Two charts\.[\s\S]*Question: And the second\?$/);
  });
  it("finds tables in an answer, also while they're being written", () => {
    expect(withTables("Here:\n| A | B |\n|---|---|\n| 1 | 2 |\n| 3 |\nDone.")).toEqual(["Here:", { columns: ["A", "B"], rows: [["1", "2"]] }, "Done."]);
    expect(withTables("| only a line |")).toEqual(["| only a line |"]);
  });
  it("works out where each line is highest and lowest", () => {
    const table = { columns: ["Epoch", "Ours (%)", "Note"], rows: [["10", "42", "a"], ["20", "58%", "b"], ["30", "58", "c"]] };
    expect(extremes(table)).toEqual(["Ours (%): highest is 58% (Epoch 20 and Epoch 30), lowest is 42 (Epoch 10)"]);
    expect(extremes({ columns: ["Set", "Time"], rows: [["News", "120"], ["Tweets", "40"]] })).toEqual(["Time: highest is 120 (News), lowest is 40 (Tweets)"]);
    expect(mixedUp(table)).toBe(false);
    expect(mixedUp({ columns: ["Epoch", "Accuracy"], rows: [["10", "42"], ["10", "20"]] })).toBe(true);
  });
  it("keeps what was measured apart from what the model saw", () => {
    expect(lookReport(["“Epoch” is cut off."], "Labels: both named.\nSay fine")).toBe("Measured in the file:\n- “Epoch” is cut off.\n\nWhat the model sees:\n- **Labels:** both named.");
    expect(lookReport([], "All good.")).toMatch(/^Measured in the file: no words[\s\S]*What the model sees:\nAll good\.$/);
    expect(lookReport(null, "Colours: red.")).toBe("What the model sees:\n- **Colours:** red.");
  });
  it("reads percentages and tables aloud", () => {
    expect(spoken("It ends at 67% at epoch 50.")).toBe("It ends at 67% at epoch 50.");
    expect(spoken("| Epoch | Ours (%) |\n|---|---|\n| 10 | 42 |\n\n- Ours (%): highest is 42")).toBe("A table with 1 row and these columns: Epoch, Ours (%). Ours (%): highest is 42.");
  });
  it("knows which figure is meant", () => {
    const other = { ...figure, name: "Figure 12: Cost", label: null };
    expect(figureAsked("What does figure 12 show?", [], [figure, other])).toBe(other);
    expect(figureAsked("What colour is the line in the plot?", [{ passage: figure, score: 1 }], [figure, other])).toBe(figure);
    expect(figureAsked("How many figures are there?", [{ passage: figure, score: 1 }], [figure])).toBeNull();
    expect(figureAsked("How fast is it?", [{ passage: figure, score: 1 }], [figure])).toBeNull();
  });
  it("reads a chart's data from a Markdown table", () => {
    expect(markdownTable("Here:\n| Epoch | Ours |\n|---|---:|\n| 10 | 42 |\n| 20 | 58 |")).toEqual({ columns: ["Epoch", "Ours"], rows: [["10", "42"], ["20", "58"]] });
    expect(markdownTable("none")).toBeNull();
  });
  it("reads well aloud", () => {
    expect(spoken("**Redis** is fastest [1].")).toBe("Redis is fastest.");
  });
});

describe("other files in the folder", () => {
  const fig = (c: string) => String.raw`\begin{figure}\includegraphics{x}\caption{${c}}\label{fig:a}\end{figure}`.replace(/(\\(?:includegraphics|caption|end))/g, "\n$1");
  const doc = (c: string) => `\\documentclass{article}\n\\begin{document}\n\\section{${c}}\nSee \\ref{fig:a} for it.\n${fig(c)}\n\\end{document}\n`;
  it("don't change the paper's numbers, labels or counts", () => {
    const map = readProject({ "old.tex": doc("Old"), "paper.tex": doc("New"), "zz.tex": doc("Copy") }, "paper.tex");
    expect(map.passages.filter((p) => p.kind === "figure").map((p) => p.name)).toEqual(["Figure 1: New", "Figure 1: Old (in old.tex, not in the paper)", "Figure 1: Copy (in zz.tex, not in the paper)"]);
    expect(map.labels.get("fig:a")?.file).toBe("paper.tex");
    expect(map.passages[0].text).toContain("1 section, 1 numbered figure");
    expect(map.passages[0].text).not.toContain("Old");
  });
});

describe("what a 3B model got wrong", () => {
  const map = readProject({ "t.tex": String.raw`\documentclass{report}
\begin{document}
\chapter{One}
\section{A}
Some words are here.
\section{B}
\chapter{Two}
\end{document}` }, "t.tex");
  it("counts chapters and sections apart", () => {
    expect(map.passages[0].text).toContain("It has 2 chapters with 2 sections,");
  });
  it("says so when an answer is only a place", () => {
    const c = checkAnswer("[1]", "Who?", [map.passages[0]]);
    expect(c.text).toContain("no answer in words");
    expect(c.sources).toHaveLength(1);
  });
});
