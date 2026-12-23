import { describe, expect, it } from "vitest";
import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { latex } from "../editor/latex";
import { isProse, wordCompletions } from "../editor/wordHints";
import { inflect, similarTo } from "./vocabulary";
import { WordIndex, prose } from "./words";

const words = (index: WordIndex, typed: string, before = "") => index.complete(typed, before).map((h) => h.word);

describe("word suggestions", () => {
  it("knows academic words from the start", () => {
    expect(words(new WordIndex(), "propo")).toEqual(expect.arrayContaining(["propose", "proposed", "proposes"]));
    expect(words(new WordIndex(), "Furth")).toContain("Furthermore");
    expect(words(new WordIndex(), "xqz")).toEqual([]);
  });
  it("puts what usually follows first", () => {
    const i = new WordIndex();
    expect(words(i, "co", "This is in ").slice(0, 2).sort()).toEqual(["comparison", "contrast"]);
    expect(words(i, "or", "used in ")[0]).toBe("order");
  });
  it("puts the project's words first, as written there", () => {
    const i = new WordIndex();
    i.setFile("a.tex", "Provenance matters. We track provenance with AdaSched on Kubernetes. The provenance of AdaSched \\cite{provkey}. % provcomment");
    expect(words(i, "prov")[0]).toBe("provenance");
    expect(words(i, "adas")).toEqual(["AdaSched"]);
    expect(words(i, "kube")).toEqual(["Kubernetes"]);
    expect(words(i, "prov")).not.toContain("provkey");
    expect(words(i, "prov")).not.toContain("provcomment");
    i.keep(new Set());
    expect(words(i, "adas")).toEqual([]);
  });
  it("doesn't learn the word being typed", () => {
    const i = new WordIndex();
    i.setFile("a.tex", "We use zebrafi and others", 14);
    expect(words(i, "zeb")).toEqual([]);
  });
  it("offers similar words in the same form", () => {
    const all = new WordIndex().complete("shows", "The table ");
    expect(all.filter((h) => h.similar).map((h) => h.word)).toEqual(["demonstrates", "illustrates", "reveals", "indicates"]);
    expect(similarTo("However")).toContain("nevertheless");
    expect(["study", "reach", "use", "occur", "agree"].map((v) => inflect(v, "ing"))).toEqual(["studying", "reaching", "using", "occurring", "agreeing"]);
  });
  it("finishes phrases only when there's little doubt", () => {
    const i = new WordIndex();
    expect(i.ahead("This is in contrast ")).toBe("to");
    expect(i.ahead("The rest of this paper ")).toBe("is organized as follows");
    for (const unsure of ["We put it on the ", "We ", "It is ", "The model ", "Done. ", "in this "]) expect(i.ahead(unsure)).toBeNull();
    i.setFile("a.tex", "The warm container pool grows. A warm container pool helps. Each warm container pool is small.");
    expect(i.ahead("We keep a warm container ")).toBe("pool");
  });
  it("reads prose without math, keys and code", () => {
    const text = prose("\\section{Good Title} see~\\ref{sec:x} $alpha$\n\\begin{align}\nbeta\n\\end{align}\n\\textbf{bold}").join(" ");
    expect(text).toMatch(/Good Title/);
    expect(text).toMatch(/bold/);
    expect(text).not.toMatch(/alpha|beta|sec/);
  });
  it("is quick in a long project", () => {
    const i = new WordIndex();
    const text = Array.from({ length: 60000 }, (_, k) => `word${String.fromCharCode(97 + (k % 26), 97 + ((k >> 3) % 26), 97 + ((k >> 6) % 26))}`).join(" ");
    i.setFile("a.tex", text);
    const from = performance.now();
    for (let k = 0; k < 20; k++) i.complete("wo", "in the ");
    expect((performance.now() - from) / 20).toBeLessThan(30);
  });
});

describe("where words are suggested", () => {
  const at = (doc: string) => {
    const pos = doc.indexOf("|");
    const state = EditorState.create({ doc: doc.replace("|", ""), extensions: [latex] });
    ensureSyntaxTree(state, state.doc.length, 5000);
    return { state, pos };
  };
  const prosey = (doc: string) => { const { state, pos } = at(doc); return isProse(state, pos); };
  it("only in text to read", () => {
    for (const yes of ["We pro|", "\\section{The pro|}", "\\textbf{a pro|", "\\begin{itemize}\n\\item We pro|", "see $x$ and pro|", "\\footnote{See \\cite{x} for pro|"]) expect(prosey(yes), yes).toBe(true);
    for (const no of ["$pro|$", "\\label{fig:pro|", "\\cite{pro|", "% pro|", "\\pro|", "\\[\nx pro|", "\\begin{align}\nx pro|", "\\url{www pro|", "\\includegraphics[width|", "\\usepackage{pro|", "\\setlength{\\pro|"]) expect(prosey(no), no).toBe(false);
  });
  it("lists from the second letter, at the end of a word", () => {
    const ask = (doc: string, explicit = false) => { const { state, pos } = at(doc); return wordCompletions(new WordIndex(), () => true)(new CompletionContext(state, pos, explicit)) as CompletionResult | null; };
    expect(ask("We prop|")?.from).toBe(3);
    expect(ask("We p|")).toBeNull();
    expect(ask("We prop|ose")).toBeNull();
    expect(ask("file.prop|")).toBeNull();
    expect(ask("This is in |")).toBeNull();
    expect(ask("This is in |", true)?.options.map((o) => o.label)).toContain("contrast");
  });
});
