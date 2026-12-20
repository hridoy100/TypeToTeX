import { describe, expect, it } from "vitest";
import { clampSplit, isLayout, layoutName, nudge, splitAt, MIN_SPLIT, MAX_SPLIT } from "./layout";

const box = { left: 100, top: 50, width: 1000, height: 600 };

describe("layouts", () => {
  it("side by side splits by x, stacked by y", () => {
    expect(splitAt("side", box, 400, 9999)).toBeCloseTo(0.3);
    expect(splitAt("stacked", box, 9999, 350)).toBeCloseTo(0.5);
  });

  it("never lets a pane vanish while dragging", () => {
    expect(splitAt("side", box, -500, 0)).toBe(MIN_SPLIT);
    expect(splitAt("stacked", box, 0, 5000)).toBe(MAX_SPLIT);
    expect(clampSplit(NaN)).toBe(0.5);
  });

  it("arrow keys move the divider in its own direction", () => {
    expect(nudge("side", 0.5, "ArrowRight")).toBeCloseTo(0.52);
    expect(nudge("side", 0.5, "ArrowDown")).toBeNull();
    expect(nudge("stacked", 0.5, "ArrowUp", true)).toBeCloseTo(0.4);
    expect(nudge("stacked", 0.5, "End")).toBe(MAX_SPLIT);
  });

  it("knows the four layouts", () => {
    for (const l of ["side", "stacked", "editor", "pdf"]) expect(isLayout(l)).toBe(true);
    expect(isLayout("grid")).toBe(false);
  });

  it("swapped layouts put the PDF first and keep the divider under the pointer", () => {
    expect(splitAt("side", box, 400, 0, true)).toBeCloseTo(0.7);
    expect(splitAt("stacked", box, 0, 200, true)).toBeCloseTo(0.75);
    expect(nudge("side", 0.5, "ArrowRight", false, true)).toBeCloseTo(0.48);
    expect(nudge("side", 0.5, "Home", false, true)).toBe(MAX_SPLIT);
    expect(layoutName("stacked", true)).toBe("PDF above editor");
    expect(layoutName("side", false)).toBe("Side by side");
  });
});
