// Where the parts of a diagram go. Boxes are put in columns along the way the diagram reads,
// so that arrows point forward; frames are laid out first and then placed like large boxes.
// Arrows go straight where they can and around boxes that are in their way.
//
// Everything here is worked out in centimetres with `u` along the reading direction and `v`
// across it, both growing forward, and turned into the page's x and y at the end.
import type { Arrow, Box, Diagram } from "./plan";

export interface Size { w: number; h: number }
export interface Placed extends Size {
  id: string;
  /** Its middle, with y growing upwards as in TikZ. */
  x: number;
  y: number;
}
export type Side = "north" | "south" | "east" | "west";
export interface Route {
  arrow: Arrow;
  /** Where on the outlines it starts and ends. */
  leaves: Side;
  enters: Side;
  /** Moved aside by this much, for two arrows side by side. */
  shift: number;
  /** All its points, ends included. */
  points: Array<{ x: number; y: number }>;
  label: { x: number; y: number };
  /** The words are next to the line, not on it. */
  beside: boolean;
}
export interface Laid {
  boxes: Placed[];
  groups: Placed[];
  routes: Route[];
  width: number;
  height: number;
}

interface Pos { u: number; v: number }
interface Rect extends Pos { id: string; du: number; dv: number }
interface Link { from: string; to: string; label: Size }

/** Between two boxes: along and across the reading direction. */
const ALONG = 0.95;
const ACROSS = 0.5;
/** Inside a frame, and above for its title. */
const PAD = 0.35;
export const TITLE = 0.5;
/** From a box to a line that goes around it. */
const CLEAR = 0.4;

// ---- Placing boxes ------------------------------------------------------

/** Places as near to `wanted` as possible, in this order and without touching. */
export function spread(wanted: number[], sizes: number[], gap: number): number[] {
  // Taking the room before each one away leaves a list that must only not decrease, whose
  // nearest fit is found by averaging neighbours that are out of order.
  const room: number[] = [];
  sizes.forEach((s, i) => room.push(i ? room[i - 1] + (sizes[i - 1] + s) / 2 + gap : 0));
  const runs: Array<{ sum: number; n: number }> = [];
  wanted.forEach((w, i) => {
    runs.push({ sum: w - room[i], n: 1 });
    while (runs.length > 1 && runs.at(-2)!.sum / runs.at(-2)!.n > runs.at(-1)!.sum / runs.at(-1)!.n) {
      const last = runs.pop()!;
      runs.at(-1)!.sum += last.sum;
      runs.at(-1)!.n += last.n;
    }
  });
  return runs.flatMap((r) => Array<number>(r.n).fill(r.sum / r.n)).map((p, i) => p + room[i]);
}

/** Links that lead back to something before them, which would make the columns go in circles. */
function backward(ids: string[], links: Link[]): Set<Link> {
  const back = new Set<Link>();
  const state = new Map<string, "open" | "done">();
  const visit = (id: string) => {
    state.set(id, "open");
    for (const l of links) {
      if (l.from !== id) continue;
      if (state.get(l.to) === "open") back.add(l);
      else if (!state.has(l.to)) visit(l.to);
    }
    state.set(id, "done");
  };
  // From where things start; what's only in circles starts at its first box.
  for (const id of ids) if (!links.some((l) => l.to === id && l.from !== id) && !state.has(id)) visit(id);
  for (const id of ids) if (!state.has(id)) visit(id);
  return back;
}

const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

/** Columns along `u`, each ordered and lined up with what its boxes are linked to. */
function place(items: Rect[], links: Link[], along: "w" | "h"): Rect[] {
  const ids = items.map((i) => i.id);
  const inner = links.filter((l) => l.from !== l.to && ids.includes(l.from) && ids.includes(l.to));
  const back = backward(ids, inner);
  const forward = inner.filter((l) => !back.has(l));
  const level = new Map(ids.map((id) => [id, 0]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const l of forward) if (level.get(l.to)! < level.get(l.from)! + 1) (level.set(l.to, level.get(l.from)! + 1), (changed = true));
  }
  // Something that only feeds in goes right before where it's used.
  for (const id of ids) {
    const to = forward.filter((l) => l.from === id).map((l) => level.get(l.to)!);
    if (to.length && !forward.some((l) => l.to === id)) level.set(id, Math.min(...to) - 1);
  }
  const columns: Rect[][] = [];
  for (const i of items) (columns[level.get(i.id)!] ??= []).push(i);
  const used = columns.filter(Boolean);

  const near = (id: string) => inner.flatMap((l) => (l.from === id ? [l.to] : l.to === id ? [l.from] : []));
  const of = new Map(items.map((i) => [i.id, i]));
  // Words on arrows that fan out from one box are halfway along, so half as far apart as the
  // boxes the arrows go to.
  const across = along === "w" ? "h" : "w";
  const twinned = (l: Link) => !!l.label.w && inner.some((o) => o.from === l.to && o.to === l.from && o.label.w);
  // To and fro with several boxes: every pair of arrows has two lines of words to fit in.
  const pairs = inner.filter((l) => twinned(l) && inner.some((o) => [o.from, o.to].filter((id) => id === l.from || id === l.to).length === 1));
  const need = new Map(items.map((r) => {
    const fanned = forward.filter((l) => l.to === r.id && l.label.w && forward.some((o) => o !== l && o.from === l.from && o.label.w));
    const paired = along === "w" && pairs.some((l) => l.to === r.id) ? 1.1 : 0;
    return [r, Math.max(r.dv, paired, ...fanned.map((l) => 2 * l.label[across] + 0.2 - ACROSS))];
  }));
  const settle = (column: Rect[], wish: (r: Rect) => number) => {
    const at = spread(column.map(wish), column.map((r) => need.get(r)!), ACROSS);
    column.forEach((r, i) => (r.v = at[i]));
  };
  for (const column of used) settle(column, () => 0);
  for (let round = 0; round < 24; round++) {
    const order = round % 2 ? [...used].reverse() : used;
    for (const column of order) {
      const wish = new Map(column.map((r) => {
        const linked = near(r.id).map((id) => of.get(id)!).filter((o) => !column.includes(o));
        return [r, linked.length ? mean(linked.map((o) => o.v)) : r.v];
      }));
      // Keep the order while lining up in the last rounds, so it comes to rest.
      if (round < 12) column.sort((a, b) => wish.get(a)! - wish.get(b)! || ids.indexOf(a.id) - ids.indexOf(b.id));
      settle(column, (r) => wish.get(r)!);
    }
  }
  let u = 0;
  used.forEach((column, i) => {
    const wide = Math.max(...column.map((r) => r.du));
    if (i) {
      // Room for the words on the arrows that cross this gap.
      const before = new Set(used.slice(0, i).flat().map((r) => r.id));
      const words = inner.filter((l) => before.has(l.from) !== before.has(l.to)).map((l) => (l.label[along] ? l.label[along] + 0.7 : 0));
      // Going down, the words of two arrows to and fro are one below the other.
      u += Math.max(ALONG, ...words) + (along === "h" ? (inner.some((l) => twinned(l) && before.has(l.from) !== before.has(l.to)) ? 0.5 : 0) : pairs.some((l) => before.has(l.from) !== before.has(l.to)) ? 1.4 : 0);
    }
    for (const r of column) r.u = u + wide / 2;
    u += wide;
  });
  return items;
}

// ---- Arrows -------------------------------------------------------------

const hits = (a: Pos, b: Pos, r: Rect, by: number): boolean => {
  // The part of the line inside the rectangle, side by side (Liang and Barsky).
  let from = 0, to = 1;
  for (const [start, step, low, high] of [[a.u, b.u - a.u, r.u - r.du / 2 - by, r.u + r.du / 2 + by], [a.v, b.v - a.v, r.v - r.dv / 2 - by, r.v + r.dv / 2 + by]]) {
    if (Math.abs(step) < 1e-9) {
      if (start <= low || start >= high) return false;
      continue;
    }
    const [p, q] = [(low - start) / step, (high - start) / step].sort((x, y) => x - y);
    from = Math.max(from, p);
    to = Math.min(to, q);
  }
  return to - from > 1e-6;
};

const cross = (a: Pos, b: Pos, c: Pos, d: Pos): boolean => {
  const turn = (p: Pos, q: Pos, r: Pos) => (q.u - p.u) * (r.v - p.v) - (q.v - p.v) * (r.u - p.u);
  return turn(a, b, c) * turn(a, b, d) < -1e-9 && turn(c, d, a) * turn(c, d, b) < -1e-9;
};

/** Two lines that run on top of each other for a while. */
const together = (a: Pos, b: Pos, c: Pos, d: Pos): boolean => {
  for (const [k, o] of [["u", "v"], ["v", "u"]] as const) {
    if (Math.abs(a[k] - b[k]) > 1e-6 || Math.abs(c[k] - d[k]) > 1e-6 || Math.abs(a[k] - c[k]) > 0.12) continue;
    if (Math.min(Math.max(a[o], b[o]), Math.max(c[o], d[o])) - Math.max(Math.min(a[o], b[o]), Math.min(c[o], d[o])) > 0.05) return true;
  }
  return false;
};

type End = "front" | "back" | "low" | "high";
interface Way { leaves: End; enters: End; points: Pos[]; shift: number }

const at = (r: Rect, end: End, shift = 0): Pos =>
  end === "front" ? { u: r.u + r.du / 2, v: r.v + shift } : end === "back" ? { u: r.u - r.du / 2, v: r.v + shift } : end === "low" ? { u: r.u + shift, v: r.v - r.dv / 2 } : { u: r.u + shift, v: r.v + r.dv / 2 };

function ways(a: Rect, b: Rect, rects: Rect[]): Way[] {
  const out: Way[] = [];
  const straight = (leaves: End, enters: End) => out.push({ leaves, enters, shift: 0, points: [at(a, leaves), at(b, enters)] });
  if (b.u - b.du / 2 > a.u + a.du / 2) {
    straight("front", "back");
    const [p, q] = [at(a, "front"), at(b, "back")];
    const mid = (p.u + q.u) / 2;
    if (Math.abs(p.v - q.v) > 0.01) out.push({ leaves: "front", enters: "back", shift: 0, points: [p, { u: mid, v: p.v }, { u: mid, v: q.v }, q] });
  } else if (b.u + b.du / 2 < a.u - a.du / 2) straight("back", "front");
  if (b.v - b.dv / 2 > a.v + a.dv / 2) straight("high", "low");
  else if (b.v + b.dv / 2 < a.v - a.dv / 2) straight("low", "high");
  // Around: along a line just outside some box, from the sides or from the front to the back.
  const lanes = [...new Set(rects.flatMap((r) => [1, 2, 3].flatMap((n) => [r.v - r.dv / 2 - n * CLEAR, r.v + r.dv / 2 + n * CLEAR])))];
  for (const v of lanes) {
    for (const end of ["low", "high"] as const) {
      const [p, q] = [at(a, end), at(b, end)];
      if (end === "low" ? v < Math.min(p.v, q.v) : v > Math.max(p.v, q.v)) out.push({ leaves: end, enters: end, shift: 0, points: [p, { u: p.u, v }, { u: q.u, v }, q] });
    }
    const [p, q] = [at(a, "front"), at(b, "back")];
    if (q.u - p.u > 2 * CLEAR) out.push({ leaves: "front", enters: "back", shift: 0, points: [p, { u: p.u + CLEAR, v: p.v }, { u: p.u + CLEAR, v }, { u: q.u - CLEAR, v }, { u: q.u - CLEAR, v: q.v }, q] });
  }
  return out;
}

const pairs = (points: Pos[]) => points.slice(1).map((p, i) => [points[i], p] as const);
const long = ([a, b]: readonly [Pos, Pos]) => Math.hypot(a.u - b.u, a.v - b.v);

/** Where the words of an arrow go: the middle of its longest part. */
const middle = (points: Pos[]): Pos => {
  const [a, b] = pairs(points).reduce((x, y) => (long(y) > long(x) + 1e-6 ? y : x));
  return { u: (a.u + b.u) / 2, v: (a.v + b.v) / 2 };
};

/** `label` has its size along u and v. */
function route(a: Rect, b: Rect, boxes: Rect[], frames: Rect[], done: Way[], labels: Rect[], label: { du: number; dv: number }): Way {
  let best: Way | null = null;
  let least = Infinity;
  const inside = (f: Rect, r: Rect) => Math.abs(f.u - r.u) < f.du / 2 && Math.abs(f.v - r.v) < f.dv / 2;
  for (const way of ways(a, b, [...boxes, ...frames])) {
    const parts = pairs(way.points);
    let cost = parts.reduce((sum, p) => sum + long(p), 0) + (way.points.length - 2) * 0.9;
    for (const r of boxes) {
      const own = r === a || r === b;
      if (parts.some(([p, q]) => hits(p, q, r, own ? -0.02 : 0.12))) cost += 100;
    }
    // A frame's edge may be crossed once to get in or out, not run through.
    for (const f of frames) if (f !== a && f !== b && !inside(f, a) && !inside(f, b) && parts.some(([p, q]) => hits(p, q, f, 0.1))) cost += 40;
    for (const d of done) for (const [p, q] of parts) for (const [r, s] of pairs(d.points)) {
      if (cross(p, q, r, s)) cost += 3;
      else if (together(p, q, r, s)) cost += 12;
    }
    if (label.du) {
      const m = middle(way.points);
      const words: Rect = { id: "", ...m, ...label };
      const over = (r: Rect) => Math.abs(r.u - m.u) < (r.du + label.du) / 2 && Math.abs(r.v - m.v) < (r.dv + label.dv) / 2;
      cost += 30 * boxes.filter(over).length + 20 * labels.filter(over).length + 4 * done.filter((d) => pairs(d.points).some(([p, q]) => hits(p, q, words, 0))).length;
    }
    for (const l of labels) if (parts.some(([p, q]) => hits(p, q, l, 0))) cost += 8;
    if (cost < least - 1e-6) [best, least] = [way, cost];
  }
  // Boxes that touch or overlap can't happen here, but never leave an arrow out.
  return best ?? { leaves: "front", enters: "back", shift: 0, points: [at(a, "front"), at(b, "back")] };
}

// ---- All of it ----------------------------------------------------------

/** Half the distance between two arrows that go to and fro between the same boxes, with the words beside them or on them. */
const TWIN = 0.14;
const TWIN_WORDS = 0.22;

export function layOut(d: Diagram, direction: "right" | "down", size: (b: Box) => Size, words: (text: string) => Size): Laid {
  const right = direction === "right";
  const along = right ? "w" : "h";
  const rect = (id: string, s: Size): Rect => ({ id, u: 0, v: 0, du: right ? s.w : s.h, dv: right ? s.h : s.w });
  const boxes = new Map(d.boxes.map((b) => [b.id, rect(b.id, size(b))]));
  const label = (text: string): Size => (text ? words(text) : { w: 0, h: 0 });
  const links: Link[] = d.arrows.map((a) => ({ from: a.from, to: a.to, label: label(a.label) }));

  // Frames first, each by itself, and then as one large box among the rest.
  const frames = d.groups.map((g) => {
    const inside = place(d.boxes.filter((b) => b.group === g.id).map((b) => boxes.get(b.id)!), links, along);
    const [low, high] = [Math.min(...inside.map((r) => r.v - r.dv / 2)), Math.max(...inside.map((r) => r.v + r.dv / 2))];
    const end = Math.max(...inside.map((r) => r.u + r.du / 2));
    const title = g.text ? TITLE : 0;
    const wide = g.text ? words(g.text).w + 0.2 : 0;
    // The title is at the top: across the reading direction or at its start.
    const du = Math.max(end + 2 * PAD + (right ? 0 : title), right ? wide : 0);
    const dv = Math.max(high - low + 2 * PAD + (right ? title : 0), right ? 0 : wide);
    const box: Rect = { id: g.id, u: 0, v: 0, du, dv };
    const shift = { u: (right ? 0 : title) / 2 - end / 2, v: (right ? title : 0) / 2 - (low + high) / 2 };
    return { box, inside: inside.map((r) => ({ r, u: r.u + shift.u, v: r.v + shift.v })) };
  });
  const owner = new Map(d.boxes.map((b) => [b.id, b.group || b.id]));
  const loose = d.boxes.filter((b) => !b.group).map((b) => boxes.get(b.id)!);
  // In the order they are first named.
  const first = (id: string) => d.boxes.findIndex((b) => owner.get(b.id) === id);
  const top = [...frames.map((f) => f.box), ...loose].sort((a, b) => first(a.id) - first(b.id));
  place(top, links.map((l) => ({ ...l, from: owner.get(l.from) ?? l.from, to: owner.get(l.to) ?? l.to })), along);
  for (const f of frames) for (const { r, u, v } of f.inside) [r.u, r.v] = [f.box.u + u, f.box.v + v];

  const outlines = frames.map((f) => f.box);
  const find = (id: string) => boxes.get(id) ?? outlines.find((f) => f.id === id)!;
  const all = [...boxes.values()];
  const done: Way[] = [];
  // Frames' titles, at their top left, are kept free of lines like the words on arrows.
  const labels: Rect[] = d.groups.flatMap((g, i) => {
    if (!g.text) return [];
    const [f, s] = [outlines[i], words(g.text)];
    const [du, dv] = right ? [s.w + 0.2, TITLE] : [TITLE, s.w + 0.2];
    return [{ id: "", u: f.u - f.du / 2 + du / 2, v: f.v - f.dv / 2 + dv / 2, du, dv }];
  });
  const found = new Map<Arrow, Way>();
  const spots = new Map<Arrow, Pos>();
  const beside = new Set<Arrow>();
  const reach = (a: Arrow) => Math.abs(find(a.from).u - find(a.to).u);
  const put = (a: Arrow, way: Way, off = 0, m = middle(way.points)) => {
    found.set(a, way);
    done.push(way);
    const s = label(a.label);
    const [du, dv] = right ? [s.w, s.h] : [s.h, s.w];
    // Beside the line for two arrows side by side, else on it.
    const spot = { u: m.u, v: m.v + off * (dv / 2 + 0.05) };
    spots.set(a, spot);
    if (off) beside.add(a);
    if (a.label) labels.push({ id: "", ...spot, du, dv });
  };
  for (const a of [...d.arrows].sort((x, y) => reach(x) - reach(y))) {
    if (found.has(a) || a.from === a.to) continue;
    const [from, to] = [find(a.from), find(a.to)];
    const twin = d.arrows.find((x) => x !== a && x.from === a.to && x.to === a.from && !found.has(x));
    if (twin) {
      const [near, far] = from.u <= to.u ? [from, to] : [to, from];
      const line = [at(near, "front"), at(far, "back")];
      const level = Math.abs(near.v - far.v) < 0.15;
      const free = near.u + near.du / 2 < far.u - far.du / 2 && !all.some((r) => r !== from && r !== to && hits(line[0], line[1], r, 0.3));
      if (free) {
        const [there, back] = from === near ? [a, twin] : [twin, a];
        const alone = level && !d.arrows.some((x) => x !== a && x !== twin && [x.from, x.to].some((id) => id === near.id || id === far.id) && d.arrows.some((y) => y.from === x.to && y.to === x.from));
        if (!alone) {
          // One of several pairs: the words go on the lines, where these are furthest from the other pairs.
          const off = Math.min(TWIN_WORDS, near.dv / 3, far.dv / 3);
          for (const [x, side] of [[there, -1], [back, 1]] as const) {
            const [p, q] = [at(near, "front", side * off), at(far, "back", side * off)];
            const s = label(x.label);
            const t = right ? Math.max(0.5, 1 - (s.w / 2 + 0.35) / (q.u - p.u)) : side < 0 ? 0.33 : 0.67;
            const way: Way = { leaves: x === there ? "front" : "back", enters: x === there ? "back" : "front", shift: side * off, points: x === there ? [p, q] : [q, p] };
            put(x, way, 0, { u: p.u + t * (q.u - p.u), v: p.v + t * (q.v - p.v) });
          }
          continue;
        }
        put(there, { leaves: "front", enters: "back", shift: -TWIN, points: [at(near, "front", -TWIN), at(far, "back", -TWIN)] }, -1);
        put(back, { leaves: "back", enters: "front", shift: TWIN, points: [at(far, "back", TWIN), at(near, "front", TWIN)] }, 1);
        continue;
      }
    }
    const s = label(a.label);
    put(a, route(from, to, all, outlines, done, labels, { du: right ? s.w : s.h, dv: right ? s.h : s.w }));
  }
  for (const a of d.arrows) {
    if (a.from !== a.to) continue;
    const r = find(a.from);
    const end = right ? "low" : "high";
    const p = at(r, end);
    const v = p.v + (right ? -0.5 : 0.5);
    put(a, { leaves: end, enters: end, shift: 0, points: [{ u: p.u - 0.2, v: p.v }, { u: p.u - 0.2, v }, { u: p.u + 0.2, v }, { u: p.u + 0.2, v: p.v }] }, right ? -1 : 1);
  }

  // To the page: rightwards, u is x and v goes down; downwards, u goes down and v is x.
  const page = (p: Pos) => (right ? { x: p.u, y: -p.v } : { x: p.v, y: -p.u });
  const side: Record<End, Side> = right ? { front: "east", back: "west", low: "north", high: "south" } : { front: "south", back: "north", low: "west", high: "east" };
  const placed = (r: Rect): Placed => ({ id: r.id, ...page(r), w: right ? r.du : r.dv, h: right ? r.dv : r.du });
  const laid = [...all, ...outlines].map(placed);
  const routes = d.arrows.map((arrow): Route => {
    const w = found.get(arrow)!;
    return { arrow, leaves: side[w.leaves], enters: side[w.enters], shift: right ? -w.shift : w.shift, points: w.points.map(page), label: page(spots.get(arrow)!), beside: beside.has(arrow) };
  });
  const xs = [...laid.flatMap((r) => [r.x - r.w / 2, r.x + r.w / 2]), ...routes.flatMap((r) => [...r.points.map((p) => p.x), ...(r.arrow.label ? [r.label.x - label(r.arrow.label).w / 2, r.label.x + label(r.arrow.label).w / 2] : [])])];
  const ys = [...laid.flatMap((r) => [r.y - r.h / 2, r.y + r.h / 2]), ...routes.flatMap((r) => r.points.map((p) => p.y))];
  return { boxes: laid.slice(0, all.length), groups: laid.slice(all.length), routes, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}
