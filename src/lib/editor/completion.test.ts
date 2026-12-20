import { describe, expect, it } from "vitest";
import { findTrigger, pathOptions } from "./completion";

describe("findTrigger", () => {
  it("completes commands after a backslash", () => {
    expect(findTrigger("text \\sec")).toEqual({ kind: "command", from: 5, prefix: "sec" });
    expect(findTrigger("text \\")).toEqual({ kind: "command", from: 5, prefix: "" });
  });

  it("completes environment names", () => {
    expect(findTrigger("\\begin{ite")).toEqual({ kind: "environment", from: 7, prefix: "ite" });
    expect(findTrigger("\\end{")).toMatchObject({ kind: "environment", prefix: "" });
  });

  it("completes labels inside ref commands, including lists", () => {
    expect(findTrigger("see \\ref{sec:")).toEqual({ kind: "label", from: 9, prefix: "sec:" });
    expect(findTrigger("\\cref{a,b")).toMatchObject({ kind: "label", prefix: "b" });
  });

  it("completes citation keys, with optional notes and lists", () => {
    expect(findTrigger("\\cite{knu")).toMatchObject({ kind: "citation", prefix: "knu" });
    expect(findTrigger("\\citep[p.~3]{a, la")).toMatchObject({ kind: "citation", prefix: "la" });
  });

  it("does nothing in plain text or closed groups", () => {
    expect(findTrigger("just words")).toBeNull();
    expect(findTrigger("\\ref{done} and")).toBeNull();
  });

  it("completes project files, images and bibliographies", () => {
    expect(findTrigger("\\input{chap")).toMatchObject({ kind: "file", prefix: "chap" });
    expect(findTrigger("\\include{")).toMatchObject({ kind: "file", prefix: "" });
    expect(findTrigger("\\includegraphics[width=3cm]{fig")).toMatchObject({ kind: "image", prefix: "fig" });
    expect(findTrigger("\\bibliography{refs,ot")).toMatchObject({ kind: "bib", prefix: "ot" });
    expect(findTrigger("\\addbibresource{")).toMatchObject({ kind: "bib" });
  });

  it("completes package and class names", () => {
    expect(findTrigger("\\usepackage[utf8]{inp")).toMatchObject({ kind: "package", prefix: "inp" });
    expect(findTrigger("\\usepackage{amsmath, gra")).toMatchObject({ kind: "package", prefix: "gra" });
    expect(findTrigger("\\documentclass[11pt]{art")).toMatchObject({ kind: "class", prefix: "art" });
  });
});

describe("pathOptions", () => {
  const files = ["main.tex", "chapters/intro.tex", "figures/prism.png", "figures/plot.pdf", "refs.bib", "notes.txt"];
  it("drops .tex for \\input but keeps image extensions", () => {
    expect(pathOptions("file", files).map((o) => o.label)).toEqual(["main", "chapters/intro"]);
    expect(pathOptions("image", files).map((o) => o.label)).toEqual(["figures/prism.png", "figures/plot.pdf"]);
    expect(pathOptions("bib", files).map((o) => o.label)).toEqual(["refs"]);
  });
});
