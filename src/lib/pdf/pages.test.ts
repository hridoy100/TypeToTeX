import { expect, test } from "vitest";
import { arrange, shownAt } from "./pages";

const show = (total: number, slices: Parameters<typeof arrange>[1]) => arrange(total, slices).map((p) => `${p.slice ?? "w"}${p.page}`).join(" ");

test("without slices the pages are the document's", () => {
  expect(show(3, [])).toBe("w0 w1 w2");
});

test("slices replace their pages, whatever their own length", () => {
  expect(show(6, [{ at: 4, count: 1, pages: 1 }, { at: 1, count: 2, pages: 3 }])).toBe("w0 10 11 12 w3 00 w5");
  expect(show(2, [{ at: 0, count: 2, pages: 1 }])).toBe("00");
});

test("finds a page of either on screen", () => {
  const slices = [{ at: 1, count: 2, pages: 3 }];
  expect(shownAt(slices, { slice: null, page: 0 })).toBe(0);
  expect(shownAt(slices, { slice: 0, page: 2 })).toBe(3);
  expect(shownAt(slices, { slice: null, page: 5 })).toBe(6);
  expect(shownAt(slices, { slice: null, page: 1 })).toBe(-1);
});
