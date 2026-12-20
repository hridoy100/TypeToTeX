import { describe, expect, it } from "vitest";
import { effectiveMode, isCompileMode } from "./compileModes";

describe("compile modes", () => {
  it("runs the chosen mode", () => {
    expect(effectiveMode("draft", "main.tex", "main.tex")).toEqual({ mode: "draft", file: null });
  });
  it("current file only compiles the open chapter", () => {
    expect(effectiveMode("part", "chapters/two.tex", "main.tex")).toEqual({ mode: "part", file: "chapters/two.tex" });
  });
  it("falls back to fast on the main file or a non-TeX file", () => {
    expect(effectiveMode("part", "main.tex", "main.tex").mode).toBe("fast");
    expect(effectiveMode("part", "refs.bib", "main.tex").mode).toBe("fast");
    expect(effectiveMode("part", null, "main.tex").mode).toBe("fast");
  });
  it("knows its modes", () => {
    expect(isCompileMode("fast")).toBe(true);
    expect(isCompileMode("quick")).toBe(false);
  });
});
