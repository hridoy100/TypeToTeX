// Conversions between PDF points (what SyncTeX speaks: origin at the page's
// top-left, 72 per inch) and screen pixels in the preview, at any zoom.

export interface Box { left: number; top: number }
export interface Area { x: number; y: number; width: number; height: number }

/** A click on a page box (from its bounding rect) to a point on the PDF page. */
export function clickToPdf(clientX: number, clientY: number, rect: Box, scale: number): { x: number; y: number } {
  return { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale };
}

/**
 * Where a PDF area sits in the scroll content, given the page box offset and
 * zoom. Tiny areas get a minimum on-screen size so the highlight stays visible.
 */
export function pdfToScreen(area: Area, box: Box, scale: number, pad = 4) {
  return {
    left: box.left + area.x * scale - pad,
    top: box.top + area.y * scale - pad,
    width: Math.max(area.width * scale, 40) + pad * 2,
    height: Math.max(area.height * scale, 12) + pad * 2,
  };
}

/**
 * Scroll position that brings an on-screen area into view, a third of the way
 * down and centred across. An area wider than the view is shown from its start,
 * so the beginning of the line is what you see.
 */
export function scrollFor(area: { left: number; top: number; width: number }, view: { width: number; height: number; scrollLeft: number }, margin = 16) {
  const top = area.top - view.height / 3;
  const visible = area.left >= view.scrollLeft && area.left + area.width <= view.scrollLeft + view.width;
  const wide = area.width > view.width - margin * 2;
  const left = visible ? view.scrollLeft : wide ? area.left - margin : area.left + area.width / 2 - view.width / 2;
  return { top: Math.max(0, top), left: Math.max(0, left) };
}

/**
 * Scroll position that keeps a PDF point at the same place on screen after a
 * zoom: `box` is its page's offset in the scroll content at the new zoom, and
 * `at` where the point was, measured from the scroller's top-left corner.
 */
export function scrollKeeping(point: { x: number; y: number }, box: Box, scale: number, at: { x: number; y: number }) {
  return { left: Math.max(0, box.left + point.x * scale - at.x), top: Math.max(0, box.top + point.y * scale - at.y) };
}

/** Zoom factor for one ctrl+wheel event: a mouse notch is about 10%, trackpad pinch steps are small and smooth. */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const delta = deltaMode === 1 ? deltaY * 16 : deltaY;
  return Math.exp(-Math.max(-20, Math.min(20, delta)) * 0.005);
}
