import { describe, expect, it } from "vitest";
import { cleanDescription, describePrompt, guessedLayout, withoutLayout, mentions, plainText, unsupported, unusable } from "./describe";
import { describeStep } from "./engine";
import { findFigures, figureNote } from "../tex/figures";

describe("plainText", () => {
  it("keeps the words of commands and drops citations", () => {
    expect(plainText("\\textbf{Taxonomy of the reviewed studies.} Following Zhang et al.~\\cite{zhangIndustrial}, see Figure~\\ref{fig:x}.")).toBe("Taxonomy of the reviewed studies. Following Zhang et al., see Figure the figure.");
  });
});

describe("mentions", () => {
  const text = [
    "Industrial automation is moving to flexible lines.",
    "Figure~\\ref{fig:scope} illustrates their main design choice: how much of the schedule may change.",
    "Other text without it. As \\Cref{fig:scope} shows, shifting one reservation opens a gap.",
    "% Figure~\\ref{fig:scope} in a comment",
  ].join("\n");

  it("finds the sentences that refer to the figure", () => {
    expect(mentions([text], "fig:scope")).toEqual([
      "Figure the figure illustrates their main design choice: how much of the schedule may change.",
      "As the figure shows, shifting one reservation opens a gap.",
    ]);
    expect(mentions([text], null)).toEqual([]);
  });
});

describe("cleanDescription", () => {
  it("takes off labels, quotes, Markdown and LaTeX", () => {
    expect(cleanDescription('**Description:** "A tree with \\textbf{five} branches."')).toBe("A tree with five branches.");
    expect(cleanDescription("```\nA bar chart.\n```")).toBe("A bar chart.");
  });

  it("keeps what follows a percentage", () => {
    expect(cleanDescription("Accuracy rises from 42% to 86\\% and then stays flat.")).toBe("Accuracy rises from 42% to 86% and then stays flat.");
  });

  it("cuts a long answer at a sentence end", () => {
    const long = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    const out = cleanDescription(long);
    expect(out.length).toBeLessThanOrEqual(600);
    expect(out.endsWith(".")).toBe(true);
  });
});

const doc = [
  "\\documentclass{acmart}",
  "\\begin{document}",
  "\\begin{figure}",
  "  \\centering",
  "  \\begin{tikzpicture}\\node (a) {Root}; \\node[below=of a] {Leaf}; \\draw (a) -- (b);\\end{tikzpicture}",
  "  \\caption{A small tree.}",
  "  \\label{fig:tree}",
  "\\end{figure}",
  "Figure~\\ref{fig:tree} shows the hierarchy.",
  "\\end{document}",
].join("\n");

describe("unsupported", () => {
  const words = "Worst-case latency per scheduler | Latency (ms) | 0 | 100 | 200 | EDF | 0.6 ms | TAS | 1.5 ms | CBS | 2.1 ms";

  it("accepts values printed in the figure and small counts", () => {
    expect(unsupported("A bar chart of three schedulers: EDF at 0.6 ms, TAS at 1.5 ms and CBS at 2.1 ms, on an axis from 0 to 200.", words)).toBeNull();
  });

  it("catches numbers the figure doesn't show", () => {
    expect(unsupported("EDF is at 0.7 ms and CBS reaches 2.8 ms.", words)).toMatch(/numbers that aren't in the figure \(0\.7, 2\.8\)/);
  });

  it("catches abbreviations spelled out from nowhere, but not ones the paper spells out", () => {
    expect(unsupported("TAS (Time-based Allocation Scheme) is second.", words)).toMatch(/spelled out TAS/);
    expect(unsupported("EDF (earliest deadline first) is lowest.", `${words}\nWe use earliest deadline first (EDF).`)).toBeNull();
  });
});

describe("guessedLayout", () => {
  it("catches axes named without seeing the figure", () => {
    expect(guessedLayout("The x-axis shows latency.")).toMatch(/which axis/);
    expect(guessedLayout("Latency is shown in ms for EDF, TAS and CBS.")).toBeNull();
  });

  it("drops only the sentences that place things on an axis", () => {
    expect(withoutLayout("A bar chart of three schedulers. The x-axis shows latency. EDF is lowest.")).toBe("A bar chart of three schedulers. EDF is lowest.");
  });
});

describe("describePrompt", () => {
  it("gives the caption, what the text says and the drawing code", () => {
    const f = findFigures(doc)[0];
    const prompt = describePrompt(f, mentions([doc], f.label), { drawing: f.tikz });
    expect(prompt).toContain("Caption: A small tree.");
    expect(prompt).toContain("- Figure the figure shows the hierarchy.");
    expect(prompt).toContain("Describe the picture it draws, not the code.");
    expect(prompt.trim().split("\n").at(-1)).toBe("Write the description.");
  });

  it("says an image is attached instead of code", () => {
    const f = findFigures(doc)[0];
    expect(describePrompt(f, [], { image: true })).toContain("The figure's image is attached.");
  });

  it("gives a text-only model the words printed in a PDF figure", () => {
    const f = findFigures(doc)[0];
    const prompt = describePrompt(f, [], { words: "Latency (ms) | 0 | 50 | 100 | EDF | TAS | CBS" });
    expect(prompt).toContain("You can't see the figure, but these are the words printed in it");
    expect(prompt).toContain("EDF | TAS | CBS");
    expect(prompt).not.toContain("image is attached");
  });
});

describe("describeStep", () => {
  const note = figureNote(findFigures(doc)[0], "main.tex");
  const job = (replies: string[], after: Array<{ severity: "error" | "warning"; file: string; line: number; message: string }> = []) => {
    const asked: string[] = [];
    return {
      asked,
      job: {
        target: note, mainFile: "main.tex", texts: { "main.tex": doc }, before: [note],
        checkBuild: async () => after, images: [], drawing: findFigures(doc)[0].tikz,
      },
      model: { chat: async (r: { user: string }) => (asked.push(r.user), replies.shift() ?? "") },
    };
  };

  it("puts the description in a \\Description line after the caption, checked to compile", async () => {
    const { job: j, model } = job(["A tree diagram with a root node at the top and one leaf below it, joined by a line."]);
    const found = (await describeStep(j, model))!;
    expect(found.verdict.kind).toBe("fixed");
    expect(found.proposal).toMatchObject({ start: 7, end: 6, source: "description", replacement: ["  \\Description{A tree diagram with a root node at the top and one leaf below it, joined by a line.}"] });
  });

  it("asks again when the answer is too short to use", async () => {
    const { job: j, model, asked } = job(["Tree.", "A tree diagram with a root node at the top and a single leaf node beneath it."]);
    expect((await describeStep(j, model))!.replies).toBe(2);
    expect(asked[1]).toContain("Your previous answer was not usable: it was too short.");
  });

  it("gives up after two unusable answers", async () => {
    const { job: j, model } = job(["", "A small tree."]);
    expect(await describeStep(j, model)).toBeNull();
  });

  it("rejects an answer that only repeats the caption", () => {
    const f = findFigures(doc)[0];
    expect(unusable("A small tree.", f)).toMatch(/too short/);
    expect(unusable("The numbers are in red. The numbers are in black. The numbers are in black.", f)).toMatch(/same thing/);
    expect(unusable("A tree diagram with one root node at the top and a single leaf node joined below it.", f)).toBeNull();
  });
});
