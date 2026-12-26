// A planned figure as LaTeX that a person can go on editing: named boxes at plain coordinates
// and a handful of styles for a diagram, an ordinary pgfplots axis for a chart.
import { cellText } from "../pictures/reading";
import { layOut, type Laid, type Route, type Size } from "./layout";
import type { Box, Chart, Diagram, Point } from "./plan";

/** Widths at \small, in centimetres: a little generous, so that text never touches a border. */
const CHAR = 0.17;
const LINE = 0.4;
/** Longest line in a box before it's broken, in characters. */
const WRAP = 18;

/** How many characters wide a piece of LaTeX prints, near enough. */
const long = (latex: string) => {
  const plain = latex.replace(/\\(?:text\w+|math\w+|underline|operatorname)\s*(?=\{)/g, "").replace(/\\[A-Za-z]+\s?/g, "n").replace(/\\(.)/g, "$1").replace(/[{}$^_]/g, "");
  return [...plain].reduce((n, c) => n + (/[ilj.,:;'!| ]/.test(c) ? 0.6 : /[A-Zmw%@]/.test(c) ? 1.3 : 1), 0);
};

/** Text broken into lines of about equal length; math stays in one piece. */
export function wrap(latex: string, most = WRAP): string[] {
  const parts = latex.match(/(?:\$[^$]*\$|\\[A-Za-z]+\{[^{}]*\}|\S)+/g) ?? [];
  const total = long(latex);
  if (total <= most) return parts.length ? [parts.join(" ")] : [""];
  const aim = total / Math.ceil(total / most);
  const lines: string[] = [""];
  for (const p of parts) {
    const line = lines.at(-1)!;
    const longer = line ? `${line} ${p}` : p;
    if (line && long(longer) > most) lines.push(p);
    // Nearer to the aim without this word: it starts the next line.
    else if (line && long(longer) > aim && long(longer) - aim > aim - long(line)) lines.push(p);
    else lines[lines.length - 1] = longer;
  }
  return lines;
}

const textSize = (lines: string[]): Size => ({ w: Math.max(...lines.map(long)) * CHAR, h: lines.length * LINE });

export function boxSize(b: Box): Size {
  const { w, h } = textSize(wrap(cellText(b.text)));
  const round = (n: number) => Math.round(n * 10) / 10;
  switch (b.shape) {
    case "decision": {
      // With aspect=2, a diamond around w by h of text is w + 2h wide.
      const wide = round(w + 2 * h + 0.5);
      return { w: wide, h: round(wide / 2) };
    }
    case "circle": {
      const d = round(Math.max(0.7, Math.hypot(w, h) + 0.15));
      return { w: d, h: d };
    }
    case "database": return { w: round(Math.max(1.5, w + 0.4)), h: round(h + 0.75) };
    case "text": return { w: round(w + 0.2), h: round(h + 0.2) };
    default: return { w: round(Math.max(1.6, w + 0.4)), h: round(h + 0.4) };
  }
}

const labelSize = (text: string): Size => {
  const { w, h } = textSize(wrap(cellText(text), 16));
  return { w: w * 0.9 + 0.15, h };
};

/** The layout in the way asked for, or the one that fits the page's width best. */
export function arrange(d: Diagram, room: number): { laid: Laid; direction: "right" | "down" } {
  const lay = (direction: "right" | "down") => ({ laid: layOut(d, direction, boxSize, labelSize), direction });
  if (d.direction !== "auto") {
    const asked = lay(d.direction);
    // Unless that makes it too small to read.
    if (asked.laid.width * 0.6 <= room) return asked;
  }
  const [right, down] = [lay("right"), lay("down")];
  if (right.laid.width <= room) return right;
  // What has to be shrunk least, unless it would then take most of the page's height.
  return down.laid.width < right.laid.width && down.laid.height < 18 ? down : right;
}

const num = (n: number) => String(Math.round(n * 100) / 100).replace(/^-0$/, "0");
const spot = (p: { x: number; y: number }) => `(${num(p.x)},${num(p.y)})`;

const name = (id: string, taken: Map<string, string>): string => {
  const known = taken.get(id);
  if (known) return known;
  const plain = id.normalize("NFKD").replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/[\s_]+/g, "-") || "part";
  let free = plain;
  for (let n = 2; [...taken.values()].includes(free); n++) free = `${plain}-${n}`;
  taken.set(id, free);
  return free;
};

const FILL: Record<string, string> = { blue: "blue!10", green: "green!12", orange: "orange!18", red: "red!10", purple: "violet!12", gray: "gray!15" };

const STYLE = {
  box: "box/.style={draw, fill=white, align=center, inner sep=4pt}",
  rounded: "round/.style={box, rounded corners=6pt}",
  decision: "decision/.style={box, diamond, aspect=2, inner sep=1pt}",
  database: "database/.style={box, cylinder, shape border rotate=90, aspect=0.2}",
  circle: "state/.style={box, circle, inner sep=1pt}",
  text: "plain/.style={align=center}",
};
const STYLE_NAME = { box: "box", rounded: "round", decision: "decision", database: "database", circle: "state", text: "plain" };

function path(r: Route, from: string, to: string): string {
  const { arrow, points, label, leaves, enters, shift, beside } = r;
  const words = arrow.label ? wrap(cellText(arrow.label), 16).join("\\\\") : "";
  const move = shift ? `[${leaves === "east" || leaves === "west" ? "yshift" : "xshift"}=${num(shift)}cm]` : "";
  const start = `(${move}${from}.${leaves})`;
  const end = `(${move}${to}.${enters})`;
  const options = ["arrow", ...(arrow.both ? ["<->"] : []), ...(arrow.dashed ? ["dashed"] : [])].join(", ");
  // On the line, the words hide it.
  const node = !words ? "" : beside ? ` \\node[words, fill=none] at ${spot(label)} {${words}};` : ` \\node[words] at ${spot(label)} {${words}};`;
  let line: string;
  if (points.length === 2) line = `${start} -- ${end}`;
  else if (from === to) line = points.map(spot).join(" -- ");
  else {
    // The turns are level with the boxes they come from and go to, so moving a box keeps corners square.
    line = `${start} -- ${points.slice(1, -1).map(spot).join(" -- ")} -- ${end}`;
  }
  return `\\draw[${options}] ${line};${node}`;
}

/** `room` is the width there is, in centimetres; a wider diagram is made smaller. */
export function diagramLatex(d: Diagram, room: number): string {
  const { laid } = arrange(d, room);
  const scale = Math.floor((room / laid.width) * 100) / 100;
  const names = new Map<string, string>();
  for (const b of [...d.boxes, ...d.groups]) name(b.id, names);
  const shapes = new Set<keyof typeof STYLE>(["box", ...d.boxes.map((b) => b.shape)]);
  const styles = [
    "font=\\small",
    ...(Object.keys(STYLE) as Array<keyof typeof STYLE>).filter((s) => shapes.has(s)).map((s) => STYLE[s]),
    ...(d.groups.length ? ["frame/.style={draw=gray, fill=gray!8, rounded corners=3pt}"] : []),
    ...(d.arrows.length ? ["arrow/.style={-{Stealth}, semithick}"] : []),
    ...(d.arrows.some((a) => a.label) ? [`words/.style={font=\\footnotesize, align=center, fill=${d.groups.length ? "gray!3" : "white"}, inner sep=1.5pt}`] : []),
    ...(scale < 1 ? [`scale=${scale}, transform shape`] : []),
  ];
  const lines = ["\\begin{tikzpicture}[", ...styles.map((s) => `  ${s},`), "]"];
  d.groups.forEach((g, i) => {
    const r = laid.groups[i];
    const id = names.get(g.id)!;
    lines.push(`  \\node[frame, minimum width=${num(r.w)}cm, minimum height=${num(r.h)}cm] (${id}) at ${spot(r)} {};`);
    if (g.text) lines.push(`  \\node[anchor=north west, font=\\small\\bfseries] at (${id}.north west) {${cellText(g.text)}};`);
  });
  d.boxes.forEach((b, i) => {
    const r = laid.boxes[i];
    const options = [STYLE_NAME[b.shape], ...(FILL[b.colour] && b.shape !== "text" ? [`fill=${FILL[b.colour]}`] : []), ...(b.shape === "text" ? [] : [`minimum width=${num(r.w)}cm`, ...(b.shape === "decision" || b.shape === "circle" ? [] : [`minimum height=${num(r.h)}cm`])])];
    lines.push(`  \\node[${options.join(", ")}] (${names.get(b.id)}) at ${spot(r)} {${wrap(cellText(b.text)).join("\\\\")}};`);
  });
  for (const r of laid.routes) lines.push(`  ${path(r, names.get(r.arrow.from)!, names.get(r.arrow.to)!)}`);
  lines.push("\\end{tikzpicture}");
  return lines.join("\n");
}

// ---- Charts --------------------------------------------------------------

/** Colours that stay apart for colour-blind readers and in grey (Okabe and Ito), each with its own mark and line. */
const LOOKS = [
  ["figblue", "0,114,178", "*", "solid"], ["figorange", "213,94,0", "square*", "dashed"], ["figgreen", "0,158,115", "triangle*", "dotted"],
  ["figpurple", "204,121,167", "diamond*", "dashdotted"], ["figyellow", "230,159,0", "pentagon*", "densely dashed"], ["figsky", "86,180,233", "o", "densely dotted"],
] as const;

const isNumber = (x: string) => /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(x);

export function chartLatex(c: Chart): string {
  const looks = c.series.map((_, i) => LOOKS[i % LOOKS.length]);
  const all = c.series.flatMap((s) => s.points);
  const values = all.map((p) => p.y);
  const names = [...new Set(all.map((p) => p.x))];
  // Names, and the places of bars, are counted along the axis and labelled.
  const counted = c.type !== "function" && (c.type === "bar" || !names.every(isNumber));
  if (counted && names.every(isNumber)) names.sort((a, b) => Number(a) - Number(b));
  const where = (p: Point) => (counted ? names.indexOf(p.x) + 1 : p.x);
  const text = (t: string) => cellText(t);
  const crowded = names.reduce((n, x) => n + long(cellText(x)) + 2, 0) > 48;
  const log = (axis: "x" | "y") => (c.log === axis || c.log === "both") && (axis === "x" ? !counted && names.every((n) => Number(n) > 0) : values.every((v) => v > 0));
  const bars = c.type === "bar";
  // Values are printed as they were given, not rounded.
  const places = Math.min(6, Math.max(...values.map((v) => (String(v).split(".")[1] ?? "").length), 0));
  const options = [
    "width=0.85\\linewidth",
    "height=6cm",
    ...(c.xlabel ? [`xlabel={${text(c.xlabel)}}`] : []),
    ...(c.ylabel ? [`ylabel={${text(c.ylabel)}}`] : []),
    ...(log("x") ? ["xmode=log"] : []),
    ...(log("y") ? ["ymode=log"] : []),
    ...(bars ? ["ybar", `bar width=${num(Math.min(0.8, 0.55 / c.series.length))}`] : []),
    // Bars that don't start at zero mislead.
    ...(bars && !log("y") ? (values.every((v) => v >= 0) ? ["ymin=0", `ymax=${Number((Math.max(...values, 1e-9) * 1.15).toPrecision(3))}`] : ["extra y ticks={0}", "extra y tick labels={}", "extra y tick style={grid=major}"]) : []),
    ...(counted ? [`xtick={1,...,${names.length}}`, `xticklabels={${names.map((n) => `{${cellText(n)}}`).join(",")}}`, ...(crowded ? ["xticklabel style={rotate=35, anchor=north east}"] : []), `xmin=0.4, xmax=${names.length + 0.6}`] : []),
    ...(!counted && c.type === "line" && names.length <= 8 && !log("x") ? [`xtick={${names.map(Number).sort((a, b) => a - b).join(",")}}`] : []),
    ...(c.type === "function" ? [`domain=${num(c.from)}:${num(c.to)}`, "samples=150", "trig format plots=rad"] : []),
    ...(bars && all.length <= 12 ? ["nodes near coords", `nodes near coords style={font=\\footnotesize, text=black, /pgf/number format/.cd, fixed, precision=${places}}`] : []),
    "axis lines=left",
    "tick align=outside",
    "scaled ticks=false",
    ...(bars ? [] : ["enlarge x limits=0.04", "enlarge y limits=0.08"]),
    "tick label style={font=\\small}, label style={font=\\small}",
    // Room below for the label of the x axis.
    ...(bars && c.series.length > 1 ? ["area legend"] : []),
    // Years are written without a comma.
    ...(!counted && c.type !== "function" && !log("x") ? ["x tick label style={/pgf/number format/1000 sep={}}"] : []),
    ...(c.series.length > 1 ? [`legend style={at={(0.5,1.04)}, anchor=south, legend columns=${Math.min(3, c.series.length)}, draw=none, font=\\small, /tikz/every even column/.append style={column sep=8pt}}`] : []),
  ].filter((o) => !(counted && !bars && o === "enlarge x limits=0.04"));
  const lines = ["\\begin{tikzpicture}"];
  for (const [colour, rgb] of new Set(looks)) lines.push(`  \\definecolor{${colour}}{RGB}{${rgb}}`);
  lines.push("  \\begin{axis}[", ...options.map((o) => `    ${o},`), "  ]");
  c.series.forEach((s, i) => {
    const [colour, , mark, line] = looks[i];
    if (c.type === "function") lines.push(`    \\addplot[${colour}, thick, ${line}, no marks] {${s.formula}};`);
    else {
      const look = bars ? `fill=${colour}${i % 2 ? "!55" : "!85"}, draw=${colour}` : c.type === "scatter" ? `${colour}, only marks, mark=${mark}` : `${colour}, thick, ${line}, mark=${mark}, mark options={solid}`;
      const points = [...s.points].sort((a, b) => (c.type === "scatter" ? 0 : Number(where(a)) - Number(where(b))));
      lines.push(`    \\addplot[${look}] coordinates {${points.map((p) => `(${where(p)},${p.y})`).join(" ")}};`);
    }
    if (c.series.length > 1) lines.push(`    \\addlegendentry{${text(s.name || `Series ${i + 1}`)}}`);
  });
  lines.push("  \\end{axis}", "\\end{tikzpicture}");
  return lines.join("\n");
}

// ---- What a screen reader says ------------------------------------------

const counts = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const listed = (all: string[]) => (all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`);

/** The figure in words, from the plan it was drawn from, so nothing in it is guessed. */
export function inWords(plan: Diagram | Chart): string {
  if (plan.kind === "diagram") {
    const text = new Map([...plan.boxes, ...plan.groups].map((b) => [b.id, b.text || b.id]));
    const parts = [`Diagram with ${counts(plan.boxes.length, "part")}: ${listed(plan.boxes.map((b) => text.get(b.id)!))}.`];
    for (const g of plan.groups) parts.push(`${text.get(g.id)} contains ${listed(plan.boxes.filter((b) => b.group === g.id).map((b) => text.get(b.id)!))}.`);
    const arrows = plan.arrows.map((a) => `${text.get(a.from)} ${a.both ? "to and from" : "to"} ${text.get(a.to)}${a.label ? ` (${a.label})` : ""}`);
    if (arrows.length) parts.push(`Arrows: ${arrows.join("; ")}.`);
    return parts.join(" ");
  }
  const axes = [plan.ylabel, plan.xlabel].filter(Boolean).join(" against ");
  if (plan.type === "function") return `Plot of ${listed(plan.series.map((s) => (s.name && s.name !== s.formula ? `${s.name}, ${s.formula},` : s.formula)))} for x from ${plan.from} to ${plan.to}.`;
  const kind = { line: "Line chart", bar: "Bar chart", scatter: "Scatter plot" }[plan.type];
  const parts = [`${kind}${axes ? ` of ${axes}` : ""}.`];
  for (const s of plan.series) {
    const first = plan.series.length > 1 || s.name ? `${s.name || "Values"}: ` : "";
    if (s.points.length <= 12) parts.push(`${first}${s.points.map((p) => `${p.x}, ${p.y}`).join("; ")}.`);
    else {
      const sorted = [...s.points].sort((a, b) => a.y - b.y);
      parts.push(`${first}${s.points.length} points, lowest ${sorted[0].y} at ${sorted[0].x}, highest ${sorted.at(-1)!.y} at ${sorted.at(-1)!.x}.`);
    }
  }
  return parts.join(" ");
}

// ---- What the document has to load ----------------------------------------

const LIBRARIES: Array<[RegExp, string]> = [
  [/\{Stealth|\{Latex|\{Triangle|-Stealth|-Latex|\{Circle|\{Bar/, "arrows.meta"],
  [/\bdiamond\b|\bcylinder\b|\btrapezium\b|\bregular polygon\b|\bstar\b|\bsemicircle\b|\bisosceles triangle\b/, "shapes.geometric"],
  [/\b(?:above|below|left|right)(?: (?:left|right))?\s*=\s*[^,\]]*\bof\b/, "positioning"],
  [/\(\$/, "calc"],
  [/\bfit\s*=/, "fit"],
  [/on background layer/, "backgrounds"],
  [/decoration\s*=\s*\{?\s*(?:\[[^\]]*\])?\s*\{?\s*brace|\bbrace\b/, "decorations.pathreplacing"],
  [/\b(?:snake|zigzag|coil|random steps)\b/, "decorations.pathmorphing"],
  [/decoration\s*=\s*\{?\s*markings|mark\s*=\s*at position/, "decorations.markings"],
  [/\bpattern\s*=/, "patterns"],
  [/\bmatrix of (?:math )?nodes\b/, "matrix"],
  [/pic\s*(?:\[[^\]]*\])?\s*\{angle|\bangle radius\b/, "angles"],
  [/"[^"\n]+"/, "quotes"],
  [/name intersections|name path/, "intersections"],
  [/ellipse callout|rectangle callout/, "shapes.callouts"],
  [/\bcloud\b/, "shapes.symbols"],
];
export const librariesFor = (code: string) => LIBRARIES.filter(([re]) => re.test(code)).map(([, name]) => name);
export const packagesForDrawing = (code: string) => (/\\begin\s*\{(?:axis|semilog[xy]axis|loglogaxis)\}/.test(code) ? ["tikz", "pgfplots"] : ["tikz"]);

/** `main` with lines for the libraries, and pgfplots' version if it was just added, before the text starts. */
export function withLibraries(main: string, libraries: string[], loaded: string[], newPlots: boolean): string {
  const missing = libraries.filter((l) => !loaded.includes(l));
  const lines = main.split("\n");
  const begin = lines.findIndex((l) => /^\s*\\begin\s*\{document\}/.test(l));
  const add = [...(newPlots ? ["\\pgfplotsset{compat=1.16}"] : []), ...(missing.length ? [`\\usetikzlibrary{${missing.join(", ")}}`] : [])];
  if (begin < 0 || !add.length) return main;
  // After the last line that loads something, as people have it.
  let after = begin;
  for (let i = begin - 1; i >= 0; i--) if (/^\s*\\(?:usepackage|RequirePackage|usetikzlibrary)\b[^%]*\}\s*(?:%.*)?$/.test(lines[i])) { after = i + 1; break; }
  lines.splice(after, 0, ...add);
  return lines.join("\n");
}

export function drawnFloat(drawing: string, caption: string, label: string, description: string | null): string {
  const inner = drawing.split("\n").map((l) => (l ? `  ${l}` : l));
  return ["\\begin{figure}[t]", "  \\centering", ...inner, `  \\caption{${caption}}`, ...(description ? [`  \\Description{${description}}`] : []), ...(label ? [`  \\label{${label}}`] : []), "\\end{figure}"].join("\n");
}
