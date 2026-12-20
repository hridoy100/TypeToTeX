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

/** Scroll position that brings an on-screen area into view, a third of the way down and centred across. */
export function scrollFor(area: { left: number; top: number; width: number }, view: { width: number; height: number; scrollLeft: number }) {
  const top = area.top - view.height / 3;
  const fits = area.left >= view.scrollLeft && area.left + area.width <= view.scrollLeft + view.width;
  const left = fits ? view.scrollLeft : area.left + area.width / 2 - view.width / 2;
  return { top: Math.max(0, top), left: Math.max(0, left) };
}
