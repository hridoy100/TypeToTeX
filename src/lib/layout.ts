// The four ways to arrange the editor and the PDF, and the divider maths.
export type Layout = "side" | "stacked" | "editor" | "pdf";

export const LAYOUTS: Array<{ id: Layout; name: string; icon: string; key: string }> = [
  { id: "editor", name: "Editor only", icon: "layout-editor", key: "1" },
  { id: "side", name: "Side by side", icon: "layout-side", key: "2" },
  { id: "stacked", name: "Editor above PDF", icon: "layout-stacked", key: "3" },
  { id: "pdf", name: "PDF only", icon: "layout-pdf", key: "4" },
];

export const MIN_SPLIT = 0.15;
export const MAX_SPLIT = 0.85;

export const clampSplit = (f: number) => (Number.isFinite(f) ? Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, f)) : 0.5);

export function isLayout(v: unknown): v is Layout {
  return LAYOUTS.some((l) => l.id === v);
}

/**
 * Editor share for a pointer position inside the work area, along the split
 * direction. When `swapped`, the PDF comes first (left or top).
 */
export function splitAt(layout: Layout, box: { left: number; top: number; width: number; height: number }, x: number, y: number, swapped = false): number {
  const f = layout === "stacked" ? (y - box.top) / box.height : (x - box.left) / box.width;
  return clampSplit(swapped ? 1 - f : f);
}

/** How the side-by-side and stacked layouts read, with or without the swap. */
export function layoutName(id: Layout, swapped: boolean): string {
  if (id === "side") return swapped ? "Side by side (PDF left)" : "Side by side";
  if (id === "stacked") return swapped ? "PDF above editor" : "Editor above PDF";
  return LAYOUTS.find((l) => l.id === id)?.name ?? id;
}

/** Arrow keys on the focused divider nudge it by 2% (10% with Shift). */
export function nudge(layout: Layout, split: number, key: string, shift = false, swapped = false): number | null {
  const step = (shift ? 0.1 : 0.02) * (swapped ? -1 : 1);
  const back = layout === "stacked" ? "ArrowUp" : "ArrowLeft";
  const fwd = layout === "stacked" ? "ArrowDown" : "ArrowRight";
  if (key === back) return clampSplit(split - step);
  if (key === fwd) return clampSplit(split + step);
  if (key === "Home") return swapped ? MAX_SPLIT : MIN_SPLIT;
  if (key === "End") return swapped ? MIN_SPLIT : MAX_SPLIT;
  return null;
}
