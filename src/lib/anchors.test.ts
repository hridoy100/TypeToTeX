import { describe, expect, it } from "vitest";
import { lineAt, locate, makeAnchor } from "./anchors";

const text = "Light bends in glass.\nBlue light bends more than red light.\nThe angle was measured six times.\n";
const at = (needle: string, t = text, nth = 0) => {
  let i = t.indexOf(needle);
  while (nth-- > 0) i = t.indexOf(needle, i + 1);
  return makeAnchor("main.tex", t, i, i + needle.length);
};
const found = (t: string, a: ReturnType<typeof at>) => {
  const r = locate(t, a);
  return r && t.slice(r.from, r.to);
};

describe("comment anchors", () => {
  it("remembers the selection without stray spaces", () => {
    const a = makeAnchor("main.tex", text, text.indexOf(" Blue") - 1, text.indexOf("light bends"));
    expect(a.quote).not.toMatch(/^\s|\s$/);
    expect(at("angle").line).toBe(3);
  });
  it("follows the text when it moves", () => {
    const a = at("Blue light");
    expect(found("New first line.\n\n" + text, a)).toBe("Blue light");
  });
  it("picks the right one of several matches", () => {
    const a = at("bends", text, 1);
    const moved = "Intro\n" + text;
    expect(locate(moved, a)!.from).toBe(moved.indexOf("bends more"));
  });
  it("stays on words that were reworded in place", () => {
    const a = at("bends more than");
    expect(found(text.replace("bends more than", "is refracted more strongly than"), a)).toBe("is refracted more strongly than");
  });
  it("gives up when the text is gone", () => {
    expect(locate("Something else entirely.", at("Blue light"))).toBeNull();
    expect(locate("", at("Blue light"))).toBeNull();
  });
  it("counts lines", () => {
    expect([lineAt("a\nb\nc", 0), lineAt("a\nb\nc", 1), lineAt("a\nb\nc", 2), lineAt("a\nb\nc", 4)]).toEqual([1, 1, 2, 3]);
  });
});
