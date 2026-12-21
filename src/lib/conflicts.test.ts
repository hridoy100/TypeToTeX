import { describe, expect, it } from "vitest";
import { assemble, conflictCount, context, settledText } from "./conflicts";
import type { Chunk } from "./api";

const chunks: Chunk[] = [
  { kind: "same", text: "a\n" },
  { kind: "conflict", mine: "m\n", theirs: "t\n" },
  { kind: "same", text: "b\n" },
  { kind: "conflict", mine: "end", theirs: "END" },
];

describe("resolving conflicts", () => {
  it("uses each choice", () => {
    expect(assemble(chunks, ["mine", "theirs"])).toBe("a\nm\nb\nEND");
    expect(assemble(chunks, ["both", "both"])).toBe("a\nm\nt\nb\nend\nEND");
  });
  it("waits until everything is decided", () => {
    expect(assemble(chunks, ["mine", null])).toBeNull();
    expect(conflictCount(chunks)).toBe(2);
    expect(settledText(chunks)).toBeNull();
    expect(settledText([{ kind: "same", text: "x" }])).toBe("x");
    expect(settledText([])).toBe("");
  });
  it("shows the lines nearby", () => {
    expect(context("1\n2\n3\n", "last")).toBe("2\n3");
    expect(context("1\n2\n3\n", "first", 1)).toBe("1");
  });
});
