import { describe, expect, it } from "vitest";
import { MOST, contextOf, fits, fragment, inline, locate, partsOf, recent, replaceIn, withContext } from "./chat";

const DOC = `\\section{One}\n${"Some words here.\n".repeat(600)}\\section{Two}\nEnd.\n`;

describe("contextOf", () => {
  it("sends the selection, which the answer may replace", () => {
    const c = contextOf("a.tex", "One two three.\nFour.", 4, 13);
    expect(c).toMatchObject({ label: "your selection (2 words)", excerpt: "two three", target: { from: 4, to: 13 } });
  });
  it("never lets part of a long selection be replaced", () => {
    const c = contextOf("a.tex", DOC, 0, DOC.length);
    expect(c.excerpt).toHaveLength(MOST);
    expect(c.target).toBeNull();
  });
  it("sends whole lines around the cursor", () => {
    const at = DOC.indexOf("words", 5000);
    const c = contextOf("a.tex", DOC, at, at);
    expect(c.excerpt.length).toBeLessThanOrEqual(MOST);
    expect(c.excerpt).toMatch(/^Some words here\.\n[\s\S]*Some words here\.$/);
    const [first, last] = c.label.match(/\d+/g)!.map(Number);
    expect(DOC.split("\n").slice(first - 1, last).join("\n")).toBe(c.excerpt);
    expect(contextOf("a.tex", "Short.", 2, 2)).toMatchObject({ label: "all of a.tex", excerpt: "Short." });
    for (const p of [0, DOC.length]) expect(contextOf("a.tex", DOC, p, p).excerpt.length).toBeGreaterThan(1000);
  });
});

it("puts errors, sections and the text before the question", () => {
  const text = withContext("Why?", contextOf("a.tex", DOC, 0, 13), DOC, [{ severity: "error", file: "a.tex", line: 3, message: "Undefined control sequence" }]);
  expect(text).toMatch(/One; Two[\s\S]*line 3: Undefined[\s\S]*<document>\n\\section\{One\}\n<\/document>[\s\S]*Why\?$/);
  expect(withContext("Hi", null, DOC, [])).toBe("Hi");
});

it("keeps the latest whole exchanges", () => {
  const t = (role: "user" | "assistant", n: number) => ({ role, content: "x".repeat(n) });
  const turns = [t("user", 10), t("assistant", 10), t("user", 10), t("assistant", 50)];
  expect(recent(turns, 65)).toEqual(turns.slice(2));
  expect(recent(turns, 100)).toEqual(turns);
  expect(recent(turns, 20)).toEqual([]);
});

describe("answers", () => {
  it("splits text and code, also while it's still coming", () => {
    expect(partsOf("Try:\n```latex\na & b\n```\nDone.")).toEqual([
      { kind: "text", text: "Try:" }, { kind: "code", lang: "latex", text: "a & b", open: false }, { kind: "text", text: "Done." },
    ]);
    expect(partsOf("```latex\nhalf")).toEqual([{ kind: "code", lang: "latex", text: "half", open: true }]);
  });
  it("marks code and bold", () => {
    expect(inline("Use `\\emph` **now**.").map((x) => x.kind)).toEqual(["plain", "code", "plain", "bold", "plain"]);
    expect(inline("so *lowers* it, 2 * 3 * 4").map((x) => x.kind)).toEqual(["plain", "italic", "plain"]);
  });
  it("offers only what fits the file", () => {
    const code = (lang: string, text: string, open = false) => ({ kind: "code" as const, lang, text, open });
    expect(fits(code("latex", "x"), "a.tex")).toBe(true);
    expect(fits(code("latex", "x", true), "a.tex")).toBe(false);
    expect(fits(code("bash", "ls"), "a.tex")).toBe(false);
    expect(fits(code("", "@article{a, }"), "a.tex")).toBe(false);
    expect(fits(code("bibtex", "@article{a, }"), "a.bib")).toBe(true);
  });
  it("takes the body and packages out of a whole document", () => {
    expect(fragment("\\documentclass{article}\n\\usepackage{booktabs, xcolor}\n\\begin{document}\n  Hi.\n\\end{document}")).toEqual({ text: "  Hi.", packages: ["booktabs", "xcolor"] });
    expect(fragment("\\usepackage[x]{tikz}\n\\tikz{}")).toEqual({ text: "\\tikz{}", packages: ["tikz"] });
  });
  it("replaces the text it was about, wherever it moved, or not at all", () => {
    const target = { path: "a.tex", from: 0, to: 5, text: "old. " };
    expect(locate("old. x", target)).toEqual({ from: 0, to: 5 });
    expect(locate("New: old. x", target)).toEqual({ from: 5, to: 10 });
    expect(locate("a old. old. x", target)).toBeNull();
    expect(locate("gone", target)).toBeNull();
    expect(replaceIn("old. x", { from: 0, to: 5 }, "new.\n")).toBe("new. x");
  });
});
