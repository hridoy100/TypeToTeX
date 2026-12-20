import { describe, expect, it } from "vitest";
import { clickToPdf, pdfToScreen, scrollFor, scrollKeeping, wheelZoomFactor } from "./geometry";

const zooms = [0.25, 0.5, 0.75, 1, 1.1, 1.37, 2, 3, 4];

describe("PDF geometry across zoom levels", () => {
  it("a double-click lands on the same PDF point at every zoom", () => {
    const point = { x: 140.5, y: 342.25 };
    for (const scale of zooms) {
      const rect = { left: 37.5, top: -812.25 }; // page box scrolled partly off screen
      const click = { x: rect.left + point.x * scale, y: rect.top + point.y * scale };
      const back = clickToPdf(click.x, click.y, rect, scale);
      expect(back.x).toBeCloseTo(point.x, 6);
      expect(back.y).toBeCloseTo(point.y, 6);
    }
  });

  it("the highlight covers the typeset line at every zoom", () => {
    const line = { x: 140, y: 258, width: 330, height: 14 };
    const box = { left: 24, top: 1200 };
    for (const scale of zooms) {
      const r = pdfToScreen(line, box, scale, 0);
      // Convert the highlight's corner back to PDF points: it must be the line's corner.
      expect((r.left - box.left) / scale).toBeCloseTo(line.x, 6);
      expect((r.top - box.top) / scale).toBeCloseTo(line.y, 6);
      expect(r.width).toBeCloseTo(Math.max(line.width * scale, 40), 6);
    }
  });

  it("jump and highlight agree: clicking the highlight maps back into the line", () => {
    const line = { x: 72, y: 500, width: 200, height: 10 };
    const box = { left: 30, top: 16 };
    for (const scale of zooms) {
      const r = pdfToScreen(line, box, scale, 0);
      const mid = clickToPdf(r.left + (line.width * scale) / 2, r.top + (line.height * scale) / 2, box, scale);
      expect(mid.x).toBeGreaterThanOrEqual(line.x);
      expect(mid.x).toBeLessThanOrEqual(line.x + line.width);
      expect(mid.y).toBeGreaterThanOrEqual(line.y);
      expect(mid.y).toBeLessThanOrEqual(line.y + line.height);
    }
  });

  it("scrolls sideways only when a zoomed-in highlight is off screen", () => {
    expect(scrollFor({ left: 100, top: 900, width: 200 }, { width: 600, height: 600, scrollLeft: 0 })).toEqual({ top: 700, left: 0 });
    const far = scrollFor({ left: 1500, top: 900, width: 400 }, { width: 600, height: 600, scrollLeft: 0 });
    expect(far.left).toBe(1400);
  });

  it("a highlight wider than the view is shown from its start", () => {
    const wide = scrollFor({ left: 1500, top: 900, width: 900 }, { width: 600, height: 600, scrollLeft: 0 });
    expect(wide.left).toBe(1484);
  });

  it("zooming keeps the PDF point under the pointer in place", () => {
    const at = { x: 220, y: 310 }; // pointer, from the scroller's corner
    for (const from of zooms) {
      const box = { left: 24, top: 16 };
      const scroll = { left: 50, top: 400 };
      // The PDF point under the pointer before zooming.
      const point = clickToPdf(scroll.left + at.x, scroll.top + at.y, box, from);
      for (const to of zooms) {
        const next = scrollKeeping(point, box, to, at);
        if (next.left === 0 || next.top === 0) continue; // clamped at the edge
        const again = clickToPdf(next.left + at.x, next.top + at.y, box, to);
        expect(again.x).toBeCloseTo(point.x, 6);
        expect(again.y).toBeCloseTo(point.y, 6);
      }
    }
  });

  it("wheel zoom steps are about 10% per notch and gentle for pinches", () => {
    expect(wheelZoomFactor(-100)).toBeCloseTo(Math.exp(0.1), 6);
    expect(wheelZoomFactor(100)).toBeCloseTo(Math.exp(-0.1), 6);
    expect(wheelZoomFactor(-3, 1)).toBeCloseTo(Math.exp(0.1), 6);
    const pinch = wheelZoomFactor(-2);
    expect(pinch).toBeGreaterThan(1);
    expect(pinch).toBeLessThan(1.02);
  });
});
