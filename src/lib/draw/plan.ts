// What a model is asked for when it draws a figure. For diagrams and charts it only says what
// is in the figure, as JSON; where things go and the LaTeX are written here (layout.ts,
// latex.ts). Models that run on a laptop are good at the first and poor at the second: drawing
// TikZ themselves, they put boxes on top of each other and labels on lines.
import { escapesTex } from "./safe";

export type Kind = "diagram" | "chart" | "free";

export const SHAPES = ["box", "rounded", "decision", "database", "circle", "text"] as const;
export type Shape = (typeof SHAPES)[number];
export const COLOURS = ["none", "blue", "green", "orange", "red", "purple", "gray"] as const;
export type Colour = (typeof COLOURS)[number];

export interface Box { id: string; text: string; shape: Shape; colour: Colour; group: string }
export interface Group { id: string; text: string }
export interface Arrow { from: string; to: string; label: string; dashed: boolean; both: boolean }
export interface Diagram {
  kind: "diagram";
  /** Which way it reads; "auto" takes the one that fits the page. */
  direction: "auto" | "right" | "down";
  boxes: Box[];
  groups: Group[];
  arrows: Arrow[];
}

export const CHARTS = ["line", "bar", "scatter", "function"] as const;
export interface Point { x: string; y: number }
export interface Series { name: string; points: Point[]; formula: string }
export interface Chart {
  kind: "chart";
  type: (typeof CHARTS)[number];
  xlabel: string;
  ylabel: string;
  log: "none" | "x" | "y" | "both";
  /** Of the x axis, for functions. */
  from: number;
  to: number;
  series: Series[];
}
export type Plan = Diagram | Chart;

const text = { type: "string" };
const object = (properties: Record<string, object>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const list = (items: object, minItems = 0) => ({ type: "array", items, minItems });

export const DIAGRAM_SCHEMA = object({
  direction: { enum: ["auto", "right", "down"] },
  groups: list(object({ id: text, text })),
  boxes: list(object({ id: text, text, shape: { enum: [...SHAPES] }, colour: { enum: [...COLOURS] }, group: text }), 1),
  arrows: list(object({ from: text, to: text, label: text, dashed: { type: "boolean" }, both: { type: "boolean" } })),
});
export const CHART_SCHEMA = object({
  type: { enum: [...CHARTS] },
  xlabel: text,
  ylabel: text,
  log: { enum: ["none", "x", "y", "both"] },
  from: { type: "number" },
  to: { type: "number" },
  series: list(object({ name: text, formula: text, points: list(object({ x: { anyOf: [{ type: "number" }, text] }, y: { type: "number" } })) }), 1),
});

export const DIAGRAM_SYSTEM = `You plan diagrams for scientific papers. A program draws them from your plan. Reply with JSON only.
"boxes": every part of the figure once, in reading order. "id" is a short name without spaces. "text" is what is written in the box: its whole name as in the description ("Collect tweets", not "Collect"), one to five words. "shape": "box" for a step or part, "rounded" for a start or end, "decision" for a yes/no question, "database" for stored data, "circle" for a state or an operation such as +, "text" for words without a border. "colour" is "none" unless a colour helps to tell kinds of parts apart or is asked for.
"groups": larger frames drawn around several boxes, only if the description names a part that contains others. A box says which one it is in with "group", the group's id, or "" if none. A group is not also a box.
"arrows": from one id to another, in the direction things flow. "label" is a word or two only where the description says what is passed or which answer it is ("yes", "no"), else "". Things sent back need their own arrow. "both" is true only for one arrow that points both ways.
"direction": "auto", unless the description asks for left to right ("right") or top to bottom ("down").
Include everything that is described and add nothing else.
Example, for "A sensor sends readings to a filter. If a reading is valid it is stored, otherwise the sensor is reset.":
{"direction":"auto","groups":[],"boxes":[{"id":"sensor","text":"Sensor","shape":"box","colour":"none","group":""},{"id":"filter","text":"Filter","shape":"box","colour":"none","group":""},{"id":"valid","text":"Valid?","shape":"decision","colour":"none","group":""},{"id":"store","text":"Readings","shape":"database","colour":"none","group":""}],"arrows":[{"from":"sensor","to":"filter","label":"readings","dashed":false,"both":false},{"from":"filter","to":"valid","label":"","dashed":false,"both":false},{"from":"valid","to":"store","label":"yes","dashed":false,"both":false},{"from":"valid","to":"sensor","label":"no, reset","dashed":false,"both":false}]}`;

export const CHART_SYSTEM = `You prepare charts for scientific papers. A program draws them from your plan. Reply with JSON only.
"type": "line" for values that change over time or another quantity, "bar" to compare things, "scatter" for separate points, "function" for a mathematical formula.
"series": one for each line, set of bars or set of points, with its "name" for the legend. "points" has "x", a number or a name, and "y", the value. For "scatter", "x" is the first quantity and "y" the second.
Copy every number exactly as it is given. Never make up, estimate, round or complete values: if a value isn't given, leave its point out.
For "function" only, "points" is [] and "formula" is written with x, numbers, + - * / ^ ( ) and sin, cos, tan, exp, ln, sqrt, abs, max, min: for example "1/(1+exp(-x))". "from" and "to" are the ends of the x axis. For other types "formula" is "" and "from" and "to" are 0.
"xlabel" and "ylabel" name the quantity with its unit, such as "Accuracy (%)". "log" is "none" unless a logarithmic axis is asked for.
Example, for "Accuracy of A and B with 10 and 20 samples: A 61.5, 70; B 58, 66.2":
{"type":"line","xlabel":"Samples","ylabel":"Accuracy","log":"none","from":0,"to":0,"series":[{"name":"A","formula":"","points":[{"x":10,"y":61.5},{"x":20,"y":70}]},{"name":"B","formula":"","points":[{"x":10,"y":58},{"x":20,"y":66.2}]}]}`;

export const FREE_SYSTEM = `You draw figures for scientific papers with TikZ.
Reply with one \`\`\`latex block and nothing else. It holds one tikzpicture environment: no \\documentclass, no preamble, no figure environment, no caption.
Work out the coordinates before you draw, in centimetres, so that nothing overlaps: leave at least 1 cm between shapes, and put labels beside lines, not on them. Keep it narrower than 11 cm.
Draw only what is described. Never make up data. Use few, light colours that are legible in print.`;

export interface Ask {
  description: string;
  /** The figure so far and what to change about it. */
  change?: { current: string; request: string };
  /** Why the last answer couldn't be used. */
  problem?: string;
}

export function drawPrompt({ description, change, problem }: Ask): string {
  const parts = [`The figure:\n${description.trim()}`];
  if (change) parts.push(`It has been drawn from this:\n${change.current}`, `Change this about it, and leave the rest as it is:\n${change.request.trim()}`);
  if (problem) parts.push(`Your last answer could not be used: ${problem}.`);
  return parts.join("\n\n");
}

// ---- Reading the answer ------------------------------------------------

export type Read<T> = { plan: T; problem?: undefined } | { plan: null; problem: string };
const bad = (problem: string) => ({ plan: null, problem });

type Loose = Record<string, unknown>;
const items = (v: unknown): Loose[] => (Array.isArray(v) ? v.filter((x): x is Loose => !!x && typeof x === "object") : []);
const words = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").replace(/\s+/g, " ").trim();
const oneOf = <T extends string>(v: unknown, all: readonly T[], otherwise: T) => (all.includes(v as T) ? (v as T) : otherwise);

function json(reply: string): Loose | null {
  const from = reply.indexOf("{");
  const to = reply.lastIndexOf("}");
  if (from < 0 || to < from) return null;
  try {
    return JSON.parse(reply.slice(from, to + 1));
  } catch {
    return null;
  }
}

/** Most boxes a figure can hold and still be read on a page. */
const MOST = 40;

export function readDiagram(reply: string): Read<Diagram> {
  const o = json(reply);
  if (!o) return bad("it wasn't complete JSON");
  const groups: Group[] = [];
  for (const g of items(o.groups)) if (words(g.id) && !groups.some((x) => x.id === words(g.id))) groups.push({ id: words(g.id), text: words(g.text) });
  const boxes: Box[] = [];
  for (const b of items(o.boxes)) {
    const id = words(b.id);
    // A frame listed as a box too is the frame.
    if (!id || boxes.some((x) => x.id === id) || groups.some((g) => g.id === id)) continue;
    const group = words(b.group);
    boxes.push({ id, text: words(b.text), shape: oneOf(b.shape, SHAPES, "box"), colour: oneOf(b.colour ?? b.color, COLOURS, "none"), group: groups.some((g) => g.id === group) ? group : "" });
  }
  if (!boxes.length) return bad("it had no boxes");
  if (boxes.length > MOST) return bad(`it had ${boxes.length} boxes, too many for one figure. Keep to the main ones`);
  const used = groups.filter((g) => boxes.some((b) => b.group === g.id));
  // A frame that nothing is in is a box.
  for (const g of groups) if (!used.includes(g)) boxes.push({ ...g, shape: "box", colour: "none", group: "" });
  const known = new Set([...boxes, ...used].map((x) => x.id));
  const arrows: Arrow[] = [];
  for (const a of items(o.arrows)) {
    const [from, to] = [words(a.from), words(a.to)];
    const lost = [from, to].find((id) => !known.has(id));
    if (lost !== undefined) return bad(`an arrow goes to "${lost}", but no box or group has that id`);
    // An arrow between a frame and a box in it can't be drawn.
    if ([[from, to], [to, from]].some(([g, b]) => boxes.some((x) => x.id === b && x.group === g))) continue;
    const label = words(a.label);
    const twin = arrows.find((x) => x.from === from && x.to === to);
    if (twin) twin.label = [...new Set([twin.label, label].filter(Boolean))].join(", ");
    else arrows.push({ from, to, label, dashed: a.dashed === true, both: a.both === true });
  }
  const direction = oneOf(o.direction, ["auto", "right", "down"], "auto");
  return { plan: tidy({ kind: "diagram", direction, boxes, groups: used, arrows }) };
}

const ANSWER = /^(?:yes|no|true|false|y|n|else|otherwise)$/i;

/** Small models draw what belongs on an arrow as a box as well, or in its place. */
function tidy(d: Diagram): Diagram {
  let { boxes, arrows } = d;
  // "Sunny? -> Yes -> next" is an arrow from "Sunny?" to "next" that says yes.
  for (const b of boxes.filter((x) => ANSWER.test(x.text))) {
    const [before, after] = [arrows.filter((a) => a.to === b.id), arrows.filter((a) => a.from === b.id)];
    if (before.length !== 1 || after.length !== 1 || before[0].from === after[0].to) continue;
    arrows = arrows.filter((a) => a !== after[0]).map((a) => (a === before[0] ? { ...a, to: after[0].to, label: b.text.toLowerCase() } : a));
    boxes = boxes.filter((x) => x !== b);
  }
  const said = arrows.flatMap((a) => a.label.toLowerCase().split(/\s*(?:,|\/|&|\band\b)\s*/));
  const onArrow = (text: string) => said.some((l) => l && (l === text || (l.length > 3 && (text.includes(l) || l.includes(text)))));
  const linked = (b: Box) => arrows.some((a) => a.from === b.id || a.to === b.id);
  boxes = boxes.filter((b) => linked(b) || !(onArrow(b.text.toLowerCase()) || (arrows.length && (b.shape === "decision" || ANSWER.test(b.text)))));
  return { ...d, boxes, arrows, groups: d.groups.filter((g) => boxes.some((b) => b.group === g.id)) };
}

const FORMULA = /^(?:\s|\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+|[-+*/^(),]|(?:sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|exp|ln|log10|log2|sqrt|abs|max|min|pi|e|x)(?![a-z0-9]))+$/i;

const NUMBER = /(?<![\w.])[-−–]?\d+(?:[,\u202f]\d{3})*(?:\.\d+)?(?:e[-+]?\d+)?|(?<![\w.])[-−–]?\.\d+/gi;
const valueOf = (n: string) => Number(n.replace(/[,\u202f]/g, "").replace(/[−–]/, "-"));

/** Every number written in a text. A dash may be a minus or a range ("1-5"), so both are taken. */
export function numbersIn(text: string): Set<number> {
  const found = [...text.replace(/(\d),(?=\d{1,2}(?!\d))/g, "$1, ").matchAll(NUMBER)].map((m) => valueOf(m[0]));
  for (const m of text.matchAll(/\d[-–](\d+(?:\.\d+)?)/g)) found.push(Number(m[1]));
  return new Set(found.filter(Number.isFinite).flatMap((n) => [n, Math.abs(n)]));
}

/** Read a chart, taking no value that `given`, what the person wrote, doesn't have. */
export function readChart(reply: string, given: string): Read<Chart> {
  const o = json(reply);
  if (!o) return bad("it wasn't complete JSON");
  const type = oneOf(o.type, CHARTS, "line");
  const series: Series[] = items(o.series).map((s) => ({
    name: words(s.name),
    formula: words(s.formula).replace(/^(?:y|f\(x\))\s*=\s*/i, "").replace(/\*\*/g, "^"),
    points: items(s.points).map((p) => ({ x: words(p.x), y: typeof p.y === "number" ? p.y : words(p.y) ? Number(words(p.y)) : NaN })).filter((p) => /[\p{L}\p{N}]/u.test(p.x) && Number.isFinite(p.y)),
  }));
  const chart: Chart = {
    kind: "chart", type, xlabel: words(o.xlabel), ylabel: words(o.ylabel), log: oneOf(o.log, ["none", "x", "y", "both"], "none"),
    from: Number(o.from) || 0, to: Number(o.to) || 0, series,
  };
  if (type === "function") {
    chart.series = series.filter((s) => s.formula);
    if (!chart.series.length) return bad('a function needs its "formula"');
    const odd = chart.series.find((s) => !FORMULA.test(s.formula));
    if (odd) return bad(`the formula "${odd.formula}" has something in it that can't be drawn`);
    if (chart.from >= chart.to) [chart.from, chart.to] = [-5, 5];
    return { plan: chart };
  }
  chart.series = series.filter((s) => s.points.length);
  if (!chart.series.length) return bad("it had no values. Copy them from the description");
  if (type === "scatter" && chart.series.some((s) => s.points.some((p) => !Number.isFinite(Number(p.x))))) return bad('in a scatter plot "x" must be a number, and names go in the "name" of a series');
  const known = numbersIn(given);
  const all = [...known];
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const made = new Set<string>();
  for (const s of chart.series) {
    for (const p of s.points) {
      // "Epochs 1 to 5" gives 2, 3 and 4 as well.
      const x = Number(p.x);
      if (Number.isFinite(x) && !known.has(x) && !(Number.isInteger(x) && x >= Math.min(low, 1) && x <= Math.max(high, s.points.length))) made.add(p.x);
      if (!known.has(p.y)) made.add(String(p.y));
    }
  }
  // One bar each, named twice: a single set of bars, which needs no legend.
  if (type === "bar" && chart.series.length > 1 && chart.series.every((s) => s.points.length === 1) && new Set(chart.series.map((s) => s.points[0].x)).size === chart.series.length) {
    chart.series = [{ name: "", formula: "", points: chart.series.map((s) => s.points[0]) }];
  }
  if (type === "scatter") {
    const seen = new Map<string, string>();
    for (const s of chart.series) for (const p of s.points) {
      const at = `(${p.x}, ${p.y})`;
      if (seen.has(at) && seen.get(at) !== s.name) return bad(`the point ${at} is in "${seen.get(at)}" and in "${s.name}". Each point belongs to one series`);
      seen.set(at, s.name);
    }
  }
  if (made.size) return bad(`it had values that aren't in the description: ${[...made].slice(0, 6).join(", ")}`);
  return { plan: chart };
}

/** The numbers a person gave that the chart doesn't show, to look at before it's used. */
export function leftOut(chart: Chart, given: string): number[] {
  if (chart.type === "function") return [];
  const shown = numbersIn([chart.xlabel, chart.ylabel, ...chart.series.map((s) => s.name)].join(" "));
  for (const s of chart.series) for (const p of s.points) {
    shown.add(p.y).add(Math.abs(p.y));
    for (const n of numbersIn(p.x)) shown.add(n);
  }
  return [...numbersIn(given)].filter((n) => !shown.has(n) && !shown.has(-n));
}

/** The drawing in a reply to FREE_SYSTEM. */
export function readFree(reply: string): Read<string> {
  const code = /\\begin\s*\{tikzpicture\}[\s\S]*\\end\s*\{tikzpicture\}/.exec(reply)?.[0];
  if (!code) return bad(/\\begin\s*\{tikzpicture\}/.test(reply) ? "it stopped before \\end{tikzpicture}. Draw it with less code" : "it had no tikzpicture");
  const out = escapesTex(code);
  return out ? bad(`it used ${out}, which a drawing doesn't need`) : { plan: code };
}
