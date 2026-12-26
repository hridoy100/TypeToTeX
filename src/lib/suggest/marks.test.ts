import { describe, expect, test } from "vitest";
import { applyTo, type Change } from "../together/text";
import { decide, follow, place, read, store, suggestions, track, write, type Mark, type Marked } from "./marks";

let ids = 0;
const newId = () => `m${++ids}`;
const as = (login: string) => ({ login, now: 1, id: newId });
function edit(s: Marked, login: string, changes: Change[], undo = false): Marked {
  return { text: applyTo(s.text, changes), marks: track(s.marks, s.text, changes, as(login), undo) };
}
const type = (s: Marked, login: string, at: number, words: string) => [...words].reduce((s, c, i) => edit(s, login, [{ from: at + i, to: at + i, insert: c }]), s);
const cut = (s: Marked, login: string, from: number, to: number) => edit(s, login, [{ from, to, insert: "" }]);
const all = (s: Marked, accept: boolean, order = s.marks.map((m) => m.id)): Marked => {
  for (const id of order) s = decide(s, id, accept);
  while (s.marks.length) s = decide(s, s.marks[0].id, accept);
  return s;
};
const show = (s: Marked) => suggestions(s).map(({ author, removed, added }) => [author, removed, added]);
const start = (text: string): Marked => ({ text, marks: [] });

describe("suggesting", () => {
  test("typing is one addition, also after going back into it", () => {
    let s = type(start("ab"), "ann", 1, "xyz");
    s = type(s, "ann", 2, "!");
    expect(s.text).toBe("ax!yzb");
    expect(show(s)).toEqual([["ann", "", "x!yz"]]);
  });
  test("backspacing and deleting forward grow one removal", () => {
    let s = cut(start("one two three"), "ann", 6, 7);
    s = cut(s, "ann", 5, 6);
    s = cut(s, "ann", 5, 6);
    expect(show(s)).toEqual([["ann", "wo ", ""]]);
  });
  test("replacing a word is one change", () => {
    const s = type(cut(start("a red car"), "ann", 2, 5), "ann", 2, "blue");
    expect(show(s)).toEqual([["ann", "red", "blue"]]);
    expect(all(s, true).text).toBe("a blue car");
    expect(all(s, false).text).toBe("a red car");
  });
  test("taking back what was just suggested leaves nothing", () => {
    expect(cut(type(start("ab"), "ann", 1, "xyz"), "ann", 1, 4)).toEqual(start("ab"));
  });
  test("typing in someone else's addition splits it", () => {
    const s = type(type(start("--"), "ann", 1, "abcd"), "bob", 3, "X");
    expect(show(s)).toEqual([["ann", "", "ab"], ["bob", "", "X"], ["ann", "", "cd"]]);
  });
  test("removals by two people side by side stay theirs and come back in order", () => {
    let s = cut(start("abcdef"), "ann", 2, 4);
    s = cut(s, "bob", 2, 3);
    s = cut(s, "bob", 1, 2);
    expect(show(s).map(([a, r]) => a + r).sort()).toEqual(["anncd", "bobb", "bobe"]);
    expect(all(s, false).text).toBe("abcdef");
    expect(all(s, false, s.marks.map((m) => m.id).reverse()).text).toBe("abcdef");
  });
  test("undo takes a removal back, in parts too", () => {
    let s = cut(start("one two"), "ann", 0, 4);
    expect(edit(s, "ann", [{ from: 0, to: 0, insert: "one " }], true)).toEqual(start("one two"));
    s = edit(s, "ann", [{ from: 0, to: 0, insert: "one" }], true);
    expect(show(s)).toEqual([["ann", " ", ""]]);
    expect(all(s, false).text).toBe("one two");
  });
  test("ordinary edits move the suggestions along", () => {
    const s = cut(type(start("abcdef"), "ann", 2, "XY"), "ann", 6, 7);
    const c = [{ from: 0, to: 1, insert: "___" }];
    const moved = { text: applyTo(s.text, c), marks: follow(s.marks, c, s.text.length) };
    expect(show(moved)).toEqual(show(s));
    expect(all(moved, false).text).toBe("___bcdef");
    expect(follow(s.marks.filter((m) => m.kind === "insert"), [{ from: 1, to: 5, insert: "" }], s.text.length)).toEqual([]);
  });
});

test("rejecting everything gives the old text back, accepting it the new one, in any order", () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 3000; round++) {
    const original = "The quick brown fox.".slice(0, 5 + rnd(15));
    let s = start(original);
    for (let i = 0; i < 12; i++) {
      const who = ["ann", "bob"][rnd(2)];
      const from = rnd(s.text.length + 1);
      const to = Math.min(s.text.length, from + (rnd(2) ? rnd(6) : 0));
      const insert = rnd(3) ? "xyzw".slice(0, rnd(5)) : "";
      const changes = [{ from, to, insert }];
      if (to + 2 < s.text.length && !rnd(4)) changes.push({ from: to + 1, to: to + 2, insert: "Q" });
      const undo = !rnd(4);
      const back = undo ? s.marks.find((m) => m.kind === "delete") : undefined;
      s = back ? edit(s, who, [{ from: back.from, to: back.from, insert: rnd(2) ? back.text.slice(0, 1) : back.text.slice(-1) }], true) : edit(s, who, changes);
      for (const m of s.marks) expect(m.kind === "insert" ? m.from < m.to && m.to <= s.text.length : m.text !== "" && m.from === m.to).toBe(true);
    }
    const order = s.marks.map((m) => m.id).sort(() => rnd(3) - 1);
    expect(all(s, false, order).text, `round ${round}`).toBe(original);
    expect(all(s, true, order).text).toBe(s.text);
  }
});

describe("keeping", () => {
  const s = type(cut(start("Light bends when it enters the glass, always and everywhere."), "ann", 20, 27), "ann", 20, "reaches ");
  const again = (text: string, m: Mark) => place(text, store(s.text, m));
  test("in the same text they are where they were", () => {
    expect(s.marks.map((m) => again(s.text, m))).toEqual(s.marks);
  });
  test("they are found again after other edits", () => {
    const text = "New start. " + s.text.replace("always", "often");
    expect(s.marks.map((m) => again(text, m)!.from)).toEqual(s.marks.map((m) => m.from + 11));
    expect(place("something else entirely", store(s.text, s.marks[1]))).toBeNull();
  });
  test("the file reads back, and nonsense in it is left out", () => {
    const book = { files: { "main.tex": s.marks.map((m) => store(s.text, m)), "b.tex": [] }, settled: ["b", "a", "b"] };
    const back = read(write(book));
    expect(back.settled).toEqual(["a", "b"]);
    expect(back.files["main.tex"].map((m) => m.id).sort()).toEqual(s.marks.map((m) => m.id).sort());
    expect(write(back)).toBe(write(book));
    expect(read('{"files":{"x":[{"id":1},null]}}')).toEqual({ files: { x: [] }, settled: [] });
  });
});
