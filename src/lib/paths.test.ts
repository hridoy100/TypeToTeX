import { describe, expect, it } from "vitest";
import { basename, dirname, imageMime, isEditable, viewKind, joinPath, movedPath, validName } from "./paths";

describe("paths", () => {
  it("splits and joins", () => {
    expect(basename("a/b/c.tex")).toBe("c.tex");
    expect(dirname("a/b/c.tex")).toBe("a/b");
    expect(dirname("c.tex")).toBe("");
    expect(joinPath("", "x.tex")).toBe("x.tex");
    expect(joinPath("ch", "x.tex")).toBe("ch/x.tex");
  });

  it("follows renames of files and folders", () => {
    expect(movedPath("ch/one.tex", "ch", "chapters")).toBe("chapters/one.tex");
    expect(movedPath("chapter.tex", "ch", "chapters")).toBe("chapter.tex");
    expect(movedPath("a.tex", "a.tex", "b.tex")).toBe("b.tex");
  });

  it("knows which files open in the editor", () => {
    expect(isEditable("main.tex")).toBe(true);
    expect(isEditable("refs.BIB")).toBe(true);
    expect(isEditable(".latexmkrc")).toBe(true);
    expect(isEditable("figure.png")).toBe(false);
    expect(isEditable("Makefile")).toBe(false);
  });

  it("validates typed names", () => {
    expect(validName("intro.tex")).toBeNull();
    expect(validName("  ")).not.toBeNull();
    expect(validName("a/b")).not.toBeNull();
    expect(validName("..")).not.toBeNull();
  });
  it("knows which files it can view", () => {
    expect(viewKind("figs/plot.PNG")).toBe("image");
    expect(viewKind("a.jpeg")).toBe("image");
    expect(viewKind("out/figure.pdf")).toBe("pdf");
    expect(viewKind("main.tex")).toBe(null);
    expect(viewKind("logo.eps")).toBe(null);
    expect(imageMime("x.svg")).toBe("image/svg+xml");
  });
});
