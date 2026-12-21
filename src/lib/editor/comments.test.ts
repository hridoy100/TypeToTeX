import { describe, expect, it } from "vitest";
import { Decoration, type DecorationSet } from "@codemirror/view";
import { ChangeSet } from "@codemirror/state";
import { placeComments } from "./comments";
import { makeAnchor } from "../anchors";
import type { Thread } from "../api";

const doc = "Light bends in glass.\nIt bends again.\n";
const thread = (number: number, quote: string) =>
  ({ number, anchor: makeAnchor("a.tex", doc, doc.indexOf(quote), doc.indexOf(quote) + quote.length) }) as Thread;
const spans = (d: DecorationSet, text: string) => {
  const out: string[] = [];
  d.between(0, text.length, (from, to) => void out.push(text.slice(from, to)));
  return out;
};

describe("comment highlights", () => {
  it("marks each thread's text and drops ones that are gone", () => {
    const threads = [thread(1, "Light"), thread(2, "bends again")];
    const placed = placeComments(Decoration.none, doc, { threads, focused: null });
    expect(spans(placed, doc)).toEqual(["Light", "bends again"]);
    expect(spans(placeComments(placed, doc, { threads: [threads[1]], focused: 2 }), doc)).toEqual(["bends again"]);
  });
  it("keeps following text that was edited since", () => {
    const threads = [thread(1, "glass")];
    let placed = placeComments(Decoration.none, doc, { threads, focused: null });
    const change = ChangeSet.of({ from: 17, insert: "xx" }, doc.length); // inside "glass"
    const next = "Light bends in glxxass.\nIt bends again.\n";
    placed = placeComments(placed.map(change), next, { threads, focused: null });
    expect(spans(placed, next)).toEqual(["glxxass"]);
  });
});
