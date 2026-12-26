// What can be measured about how a PDF figure looks: words cut off at its edges, words printed
// over each other and very small print. An author who can't see the figure has no other way to
// notice these, and small vision models miss them or make them up.

/** A run of words in a PDF, as a box that may be turned. */
export interface Mark {
  text: string;
  /** Where its baseline begins, in points. */
  x: number;
  y: number;
  /** Along the baseline, and from baseline to the top of the letters. */
  width: number;
  height: number;
  /** The direction of the baseline, in radians. */
  angle: number;
}
export type Box = [left: number, bottom: number, right: number, top: number];
type Point = [number, number];

/** Letters fill about this much of their size above the baseline. */
const RISE = 0.72;
/** Print smaller than this, in points, is hard to read on paper. */
export const SMALL = 5;

const corners = (m: Mark): Point[] => {
  const [c, s] = [Math.cos(m.angle), Math.sin(m.angle)];
  const at = (a: number, b: number): Point => [m.x + a * c - b * s, m.y + a * s + b * c];
  return [at(0, 0), at(m.width, 0), at(m.width, m.height * RISE), at(0, m.height * RISE)];
};

/** How far two boxes reach into each other, by the direction in which it's least; 0 when they don't. */
function depth(a: Mark, b: Mark): number {
  const [p, q] = [corners(a), corners(b)];
  let least = Infinity;
  for (const angle of [a.angle, a.angle + Math.PI / 2, b.angle, b.angle + Math.PI / 2]) {
    const along = ([x, y]: Point) => x * Math.cos(angle) + y * Math.sin(angle);
    const [u, v] = [p.map(along), q.map(along)];
    least = Math.min(least, Math.min(Math.max(...u), Math.max(...v)) - Math.max(Math.min(...u), Math.min(...v)));
    if (least <= 0) return 0;
  }
  return least;
}

/** Whether none of it is on the page, so nobody sees it. */
export const isOutside = (m: Mark, page: Box) => {
  const at = corners(m);
  const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])];
  return Math.max(...xs) <= page[0] || Math.min(...xs) >= page[2] || Math.max(...ys) <= page[1] || Math.min(...ys) >= page[3];
};

function edgesCut(m: Mark, page: Box): string[] {
  const at = corners(m);
  const slack = m.height * 0.1;
  const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])];
  return [
    Math.min(...xs) < page[0] - slack && "left", Math.max(...xs) > page[2] + slack && "right",
    Math.min(...ys) < page[1] - slack && "bottom", Math.max(...ys) > page[3] + slack && "top",
  ].filter((e): e is string => !!e);
}

const quoted = (m: Mark) => `“${m.text.length > 60 ? `${m.text.slice(0, 58)}…` : m.text}”`;
const listed = (all: string[], most: number) => `${all.slice(0, most).join(", ")}${all.length > most ? ` and ${all.length - most} more` : ""}`;

/** What's wrong with how the words of a figure are laid out, in sentences. `page` is null for one typeset on a larger page. */
export function layoutProblems(marks: Mark[], page: Box | null): string[] {
  const out: string[] = [];
  const read = marks.filter((m) => /[\p{L}\d]/u.test(m.text) && m.height > 0);
  // Hundreds of labels would take long to compare, and longer to listen to.
  const seen = (page ? read.filter((m) => !isOutside(m, page)) : read).slice(0, 500);
  if (page) {
    for (const m of seen) {
      const edges = edgesCut(m, page);
      if (edges.length) out.push(`${quoted(m)} is cut off at the ${edges.join(" and ")} edge.`);
    }
    // pdf.js leaves letters out of words that lie off the page, so a line of them comes in bits.
    const lines: Mark[][] = [];
    for (const m of read.filter((m) => isOutside(m, page))) {
      const line = lines.find(([l]) => l.angle === m.angle && Math.abs((m.y - l.y) * Math.cos(l.angle) - (m.x - l.x) * Math.sin(l.angle)) < l.height * 0.2);
      if (line) line.push(m);
      else lines.push([m]);
    }
    for (const line of lines) {
      const edge = edgesCut(line[0], page)[0] ?? "outer";
      out.push(line.length === 1 ? `${quoted(line[0])} is outside the picture, past its ${edge} edge, so nobody can see it.` : `A line of words is outside the picture, past its ${edge} edge, so nobody can see it. It has these letters: ${quoted({ ...line[0], text: line.map((m) => m.text).join(" … ") })}.`);
    }
  }
  const pairs: string[] = [];
  for (let i = 0; i < seen.length; i++) {
    for (let j = i + 1; j < seen.length; j++) {
      const [a, b] = [seen[i], seen[j]];
      // Drawn twice in one place on purpose, for bold or an outline.
      if (a.text === b.text && Math.hypot(a.x - b.x, a.y - b.y) < a.height * 0.3) continue;
      if (depth(a, b) > Math.min(a.height, b.height) * 0.2) pairs.push(`${quoted(a)} with ${quoted(b)}`);
    }
  }
  if (pairs.length) out.push(`Words are printed over each other: ${listed(pairs, 3)}.`);
  const small = seen.filter((m) => m.height < SMALL).sort((a, b) => a.height - b.height);
  if (small.length) out.push(`Some print is very small, ${Number(small[0].height.toFixed(1))} pt in the file, before LaTeX scales it: ${listed([...new Set(small.map(quoted))], 4)}.`);
  return out;
}

const HUES: Array<[to: number, name: string]> = [[15, "red"], [42, "orange"], [68, "yellow"], [165, "green"], [195, "cyan"], [255, "blue"], [290, "purple"], [345, "pink"], [360, "red"]];

/** The colours a picture has, the most common first, from its pixels (red, green, blue, opacity). Greys don't count. */
export function coloursOf(pixels: Uint8ClampedArray): string[] {
  const seen = new Map<string, number>();
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
    const span = most - least;
    if (most < 50 || span / most < 0.35) continue;
    const hue = ((most === r ? (g - b) / span : most === g ? 2 + (b - r) / span : 4 + (r - g) / span) * 60 + 360) % 360;
    const name = HUES.find(([to]) => hue <= to)![1];
    const said = (name === "red" || name === "orange") && most < 165 && span / most < 0.75 ? "brown" : name;
    seen.set(said, (seen.get(said) ?? 0) + 1);
  }
  // Fewer than these are the blurred edges between two colours.
  const enough = (pixels.length / 4) * 0.0005;
  return [...seen].filter(([, n]) => n >= enough).sort((a, b) => b[1] - a[1]).map(([name]) => name);
}
/** Whether a question tells things apart by colour. */
export const namesColour = (question: string) => /\b(?:colou?r\w*|red|orange|yellow|green|cyan|turquoise|teal|blue|purple|violet|pink|magenta|brown)\b/i.test(question);
