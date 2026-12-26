import { describe, expect, it } from "vitest";
import { coloursOf, layoutProblems, namesColour, type Box, type Mark } from "./figureLook";

const page: Box = [0, 0, 200, 100];
const mark = (text: string, x: number, y: number, width: number, height = 10, angle = 0): Mark => ({ text, x, y, width, height, angle });

describe("layoutProblems", () => {
  it("finds nothing wrong with words that have room", () => {
    expect(layoutProblems([mark("Epoch", 80, 5, 30), mark("10", 20, 20, 10), mark("20", 32, 20, 10), mark("Accuracy", 12, 30, 40, 10, Math.PI / 2)], page)).toEqual([]);
  });
  it("finds words cut off at an edge, also turned ones", () => {
    expect(layoutProblems([mark("A long label", 170, 50, 60)], page)).toEqual(["“A long label” is cut off at the right edge."]);
    expect(layoutProblems([mark("Accuracy", 3, 30, 40, 10, Math.PI / 2)], page)).toEqual(["“Accuracy” is cut off at the left edge."]);
  });
  it("tells of words nobody sees once, though they come in bits", () => {
    const up = Math.PI / 2;
    expect(layoutProblems([mark("E", -5, 14, 6, 10, up), mark("o", -5, 28, 6, 10, up)], page)).toEqual(["A line of words is outside the picture, past its left edge, so nobody can see it. It has these letters: “E … o”."]);
  });
  it("finds words over each other, but not slanted neighbours or doubled ones", () => {
    expect(layoutProblems([mark("Transformer", 20, 5, 60), mark("Mixture", 60, 5, 40)], page)).toEqual(["Words are printed over each other: “Transformer” with “Mixture”."]);
    const slanted = Math.PI / 4;
    expect(layoutProblems([mark("Transformer", 40, 10, 50, 10, slanted), mark("Mixture", 60, 10, 50, 10, slanted)], page)).toEqual([]);
    expect(layoutProblems([mark("Title", 40, 50, 30), mark("Title", 40.5, 50, 30)], page)).toEqual([]);
  });
  it("finds very small print", () => {
    expect(layoutProblems([mark("n = 5", 40, 50, 12, 3)], page)[0]).toMatch(/very small, 3 pt in the file.*“n = 5”/);
  });
  it("doesn't look for edges on a page made for the drawing", () => {
    expect(layoutProblems([mark("Client", -20, 50, 30)], null)).toEqual([]);
  });
});

it("names the colours in a picture, without greys and stray pixels", () => {
  const of = (...runs: Array<[number, number, number, number]>) => new Uint8ClampedArray(runs.flatMap(([n, r, g, b]) => Array.from({ length: n }, () => [r, g, b, 255]).flat()));
  expect(coloursOf(of([5000, 255, 255, 255], [500, 90, 90, 90], [60, 31, 119, 180], [50, 255, 127, 14], [40, 44, 160, 44], [30, 140, 86, 75], [1, 255, 0, 255]))).toEqual(["blue", "orange", "green", "brown"]);
  expect(["And the green line?", "Which colours?", "Is Fred better?"].map(namesColour)).toEqual([true, true, false]);
});
