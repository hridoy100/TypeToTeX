import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { ghostContext } from "./ghost";

const at = (doc: string, explicit = false) => {
  const pos = doc.indexOf("|");
  const state = EditorState.create({ doc: doc.replace("|", "") });
  return ghostContext(state, pos, explicit);
};

describe("ghostContext", () => {
  it("asks after a few words and a space at the end of a line", () => {
    expect(at("We propose a new |")).toEqual({ prefix: "We propose a new ", suffix: "" });
    expect(at("\\section{The new method |}")).toMatchObject({ suffix: "}" });
  });

  it("waits otherwise", () => {
    expect(at("We propose a ne|")).toBeNull();
    expect(at("We |")).toBeNull();
    expect(at("We propose |")).not.toBeNull();
    expect(at("We propose a new | method")).toBeNull();
    expect(at("% a comment line here |")).toBeNull();
    expect(at("see \\ref{sec:intro, |")).toBeNull();
  });

  it("asks anywhere at a line's end when asked for", () => {
    expect(at("We propose a ne|", true)).not.toBeNull();
  });
});
