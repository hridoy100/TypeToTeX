import { describe, expect, it } from "vitest";
import { applyEdits, hide, paragraphAt, pieces, reveal, startsSentence, systemFor, tidy, touchesComment, wholeWords, wordEdits } from "./writing";

const r = String.raw;
const DOC = r`\section{Intro}
We propose a method that reduce latency~\cite{a,b} by $x_1$ percent. % check
It work well.

\begin{equation}
  a = b
\end{equation}
where the values is taken from Table~\ref{tab:x}.

\begin{itemize}
  \item This are the first point.
  \item Second point have more words.
\end{itemize}
\begin{tabular}{l} some words in a cell \\ \end{tabular}
`;

describe("pieces", () => {
  it("takes running text and leaves math, tables and commands", () => {
    const found = pieces(DOC, 0, DOC.length).map((p) => DOC.slice(p.from, p.to));
    expect(found).toHaveLength(4);
    expect(found[0]).toContain("We propose");
    expect(found[1]).toMatch(/^where the values/);
    expect(found[2]).toBe(r`\item This are the first point.`);
    expect(found.join()).not.toMatch(/a = b|cell/);
  });
  it("cuts long paragraphs at sentences, losing nothing", () => {
    const long = "This is a sentence of some length here. ".repeat(80);
    const found = pieces(long, 0, long.length);
    expect(found.length).toBeGreaterThan(2);
    expect(found.map((p) => long.slice(p.from, p.to)).join(" ")).toBe(long.trim());
    expect(found.every((p) => p.to - p.from <= 1100 && long[p.to - 1] === ".")).toBe(true);
  });
});

describe("reveal", () => {
  const asked = hide(r`It reduce \emph{latency}~\cite{a} by $x$ and 40\% % note`);
  it("hides citations, math and comments", () => {
    expect(asked.text).toBe(r`It reduce \emph{latency}[[1]] by [[2]] and 40\% [[3]]`);
  });
  it("puts them back", () => {
    expect(reveal(r`It reduces \emph{latency}[[1]] by [[2]] and 40\% [[3]]`, asked, "grammar").text).toBe(r`It reduces \emph{latency}~\cite{a} by $x$ and 40\% % note`);
  });
  it("refuses an answer that touches the LaTeX or a number", () => {
    for (const bad of [
      r`It reduces \emph{latency} by [[2]] and 40\% [[3]]`, r`It reduces latency[[1]] by [[2]] and 40\% [[3]]`, r`It reduces \emph{latency}[[1]] by [[2]] and 45\% [[3]]`,
      r`It reduces \emph{latency}[[2]] by [[1]] and 40\% [[3]]`, "", r`It reduces \emph{latency}[[1]] by [[2]] and 40% [[3]]`,
    ]) expect(reveal(bad, asked, "grammar").text).toBeNull();
  });
});

describe("sure corrections", () => {
  const SAID = "What is needed or whatever? decide the clean overlay.";
  const at = SAID.indexOf("decide");
  const short = hide("decide the clean overlay.");
  it("starts a sentence with a capital, whatever the model says", () => {
    expect(startsSentence(SAID, at)).toBe(true);
    for (const mode of ["grammar", "clearer", "shorter"] as const) expect(reveal("decide the clean overlay.", short, mode, true).text).toBe("Decide the clean overlay.");
    expect(tidy(SAID, false)).toBe("What is needed or whatever? Decide the clean overlay.");
  });
  it("takes a good answer to a short text, without the model's extras", () => {
    expect(reveal("Decide the clean overlay. [[1]]", short, "grammar", true).text).toBe("Decide the clean overlay.");
    expect(reveal("Decide on the clean overlay.\n\nI capitalized the first word.", short, "grammar", true).text).toBe("Decide on the clean overlay.");
    expect(reveal("Please decide which clean overlay to use.", short, "clearer", true).text).toBe("Please decide which clean overlay to use.");
    expect(systemFor("grammar", short)).not.toContain("[[");
    expect(systemFor("grammar", hide("as $x$ grows"))).toContain("[[1]]");
  });
  it("knows where a sentence doesn't start", () => {
    for (const [text, starts] of [["\\begin{document}\n|we", true], ["A paragraph.\n\n|we", true], ["as in \\[a\\]\n\n|we", true], ["We put\n\\begin{figure}\nx.\n\\end{figure}\n|it here", false], ["It ends.\n\\begin{figure}\nx\n\\end{figure}\n|we", true], ["as shown~\\cite{a} |we", false], ["first, |we", false], ["\\item |we", null], ["the rule: |we", null], ["\\section{A}\\label{a}\n|we", true], ["|we", true], ["see e.g. |we", false], ["a = b\n\\end{equation}\n|where", false], ["the big |one", false]] as const)
      expect(startsSentence(text.replace("|", ""), text.indexOf("|")), text).toBe(starts);
    for (const same of ["We use e.g. trees and Fig. a too.", "It is new. iPhone users and mRNA agree.", "Smith et al. show it.", "that that is", "for i in x", "a state-of-the-art thing"]) expect(tidy(same, false)).toBe(same);
  });
  it("doesn't start part of a sentence with a capital", () => {
    const part = hide("decide the clean overlay");
    expect(reveal("Decide on the clean overlay", part, "grammar", false).text).toBe("decide on the clean overlay");
    expect(reveal("Decide on the clean overlay", part, "grammar", null).text).toBe("Decide on the clean overlay");
    expect(reveal("I decide on it all", hide("i decide on it all"), "grammar", false).text).toBe("I decide on it all");
    expect(reveal("LSTM models decide it", hide("lstm models decide it"), "grammar", false).text).toBe("LSTM models decide it");
  });
  it("corrects slips that are always wrong", () => {
    expect(tidy("i am sure the the model , as i hope, works .", true)).toBe("I am sure the model, as I hope, works.");
  });
});

describe("wordEdits", () => {
  const go = (source: string, next: string) => {
    const edits = wordEdits(source, { from: 0, to: source.length }, next);
    return { edits, text: applyEdits(source, edits) };
  };
  it("changes only the words that differ and keeps line breaks", () => {
    const { edits, text } = go("We proposes a\nmethod that work\nwell.", "We propose a method that works well.");
    expect(text).toBe("We propose a\nmethod that works\nwell.");
    expect(edits).toHaveLength(2);
  });
  it("adds and removes words", () => {
    expect(go("It is very fast.", "It is fast.").text).toBe("It is fast.");
    expect(go("Very fast it is.", "fast it is.").text).toBe("fast it is.");
    expect(go("It fast.", "It is fast.").text).toBe("It is fast.");
    expect(go("cat sat.", "The cat sat.").text).toBe("The cat sat.");
    expect(go("It is fast indeed", "It is fast").text).toBe("It is fast");
    expect(go("Same.", "Same.").edits).toEqual([]);
  });
});

it("leaves changes beside a comment out", () => {
  const s = "It work. % note\nIt fine.";
  expect(touchesComment(s, { from: 3, to: 7, insert: "works" })).toBe(false);
  expect(touchesComment(s, { from: 15, to: 15, insert: " Yes" })).toBe(true);
  expect(touchesComment(s, { from: 11, to: 18, insert: "note It" })).toBe(true);
  expect(touchesComment(s, { from: 18, to: 18, insert: " is" })).toBe(false);
});

it("grows a selection to whole words", () => {
  const s = "We reduce it.";
  expect(wholeWords(s, { from: 4, to: 7 })).toEqual({ from: 3, to: 9 });
  expect(wholeWords(s, { from: 3, to: 10 })).toEqual({ from: 3, to: 10 });
  expect(wholeWords(s, { from: 0, to: 13 })).toEqual({ from: 0, to: 13 });
});

it("finds the paragraph around the cursor", () => {
  const s = "One.\n\nTwo\nlines.\n\nThree.";
  const p = paragraphAt(s, s.indexOf("lines"));
  expect(s.slice(p.from, p.to)).toBe("Two\nlines.");
  expect(paragraphAt("abc", 1)).toEqual({ from: 0, to: 3 });
});
