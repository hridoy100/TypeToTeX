// The live preview shows the whole document with newer versions of some chapters in
// it. This works out which page comes from which PDF.

/** `count` pages from `at` (0-based) are replaced by the slice's own `pages`. */
export interface Span { at: number; count: number; pages: number }

/** A page on screen: `slice` is the slice it is from, or null for the whole document. All 0-based. */
export interface PageOf { slice: number | null; page: number }

export function arrange(total: number, slices: Span[]): PageOf[] {
  const out: PageOf[] = [];
  const order = slices.map((_, i) => i).sort((a, b) => slices[a].at - slices[b].at);
  let next = 0;
  for (const i of order) {
    const s = slices[i];
    for (; next < Math.min(s.at, total); next++) out.push({ slice: null, page: next });
    for (let p = 0; p < s.pages; p++) out.push({ slice: i, page: p });
    next = Math.max(next, s.at + s.count);
  }
  for (; next < total; next++) out.push({ slice: null, page: next });
  return out;
}

/** Where a page is on screen, or -1 if it was replaced. */
export function shownAt(slices: Span[], from: PageOf): number {
  const total = slices.reduce((n, s) => Math.max(n, s.at + s.count), from.page + 1);
  return arrange(total, slices).findIndex((p) => p.slice === from.slice && p.page === from.page);
}
