// Finding the places in a project that a question is about, without a model: word matching that
// knows word forms, near-synonyms, numbers of tables and figures, and follows references.
import { similarTo } from "../words/vocabulary";
import type { Kind, Passage, ProjectMap, TableData } from "./map";

const STOP = new Set(`a an the of in on at to for by with from as and or but if is are was were be been being it its this that these those there here we our you your i my me they their he she his her what which who whom whose when where why how do does did done can could will would should may might must have has had not no any some about into than then so such also just only very more most much many
tell say says said show shows find give explain describe mention mentioned mentions paper document project text article thesis please list word words according use used using get got make made`.split(/\s+/));

/** A word without its endings, near enough for "reduces", "reduced" and "reduction" to meet. */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/['’]s?$/, "");
  if (w.length < 5 || /\d/.test(w)) return w.length > 3 ? w.replace(/([^su])s$/, "$1") : w;
  w = w.replace(/ies$/, "y").replace(/(ss|x|ch|sh)es$/, "$1").replace(/([^su])s$/, "$1");
  w = w.replace(/(?:ational|ation|ations)$/, "ate").replace(/(?:uction|uctions)$/, "uce").replace(/ment$/, "").replace(/(?:ingly|edly|ly)$/, "");
  const cut = w.replace(/(?:ing|ed)$/, "");
  if (cut !== w && cut.length >= 3 && /[aeiouy]/.test(cut)) w = cut.replace(/([bdfgmnprt])\1$/, "$1");
  return w.length > 4 ? w.replace(/e$/, "") : w;
}

const GREEK: Record<string, string> = { α: "alpha", β: "beta", γ: "gamma", δ: "delta", ε: "epsilon", θ: "theta", λ: "lambda", μ: "mu", π: "pi", ρ: "rho", σ: "sigma", τ: "tau", φ: "phi", ω: "omega", η: "eta", κ: "kappa", χ: "chi", ψ: "psi" };

export const wordsOf = (text: string): string[] => {
  const out: string[] = [];
  for (const m of text.replace(/[α-ω]/g, (c) => (GREEK[c] ? ` ${GREEK[c]} ` : c)).matchAll(/\p{L}[\p{L}\d]*(?:[-'’][\p{L}\d]+)*|\d+(?:[.,]\d+)*/gu)) {
    out.push(m[0]);
    if (m[0].includes("-")) out.push(...m[0].split("-"));
  }
  return out;
};
const terms = (text: string) => wordsOf(text).filter((w) => !STOP.has(w.toLowerCase()) && w.length > 1).map(stem);

interface Entry { counts: Map<string, number>; length: number }

export class Search {
  private entries: Entry[];
  private in = new Map<string, number>();
  private average: number;

  readonly map: ProjectMap;
  constructor(map: ProjectMap) {
    this.map = map;
    this.entries = map.passages.map((p) => {
      const counts = new Map<string, number>();
      const all = p.kind === "overview" ? [] : [...terms(p.text), ...terms(`${p.name} ${p.section} ${p.label ?? ""}`).flatMap((t) => [t, t])];
      for (const t of all) counts.set(t, (counts.get(t) ?? 0) + 1);
      for (const t of counts.keys()) this.in.set(t, (this.in.get(t) ?? 0) + 1);
      return { counts, length: all.length };
    });
    this.average = this.entries.reduce((n, e) => n + e.length, 0) / Math.max(1, this.entries.length);
  }

  /** The passages that fit the question, best first. `earlier` is the question before, for "and the other one?". */
  find(question: string, earlier = ""): Array<{ passage: Passage; score: number }> {
    const wanted = new Map<string, number>();
    const want = (text: string, weight: number) => {
      for (const w of wordsOf(text)) {
        if (STOP.has(w.toLowerCase()) || w.length < 2) continue;
        const s = stem(w);
        wanted.set(s, Math.max(wanted.get(s) ?? 0, weight));
        for (const o of similarTo(w)) if (!STOP.has(o)) wanted.set(stem(o), Math.max(wanted.get(stem(o)) ?? 0, weight * 0.35));
      }
    };
    want(question, 1);
    if (earlier && (terms(question).length < 3 || /\b(it|its|they|them|that|those|this|these|one|ones|other|same)\b/i.test(question))) want(earlier, 0.4);

    const asks = (re: RegExp) => re.test(question);
    const boost: Partial<Record<Kind, number>> = {
      table: asks(/\btable|\bhow (?:much|many|fast|long|high|low|large)|\b(?:highest|lowest|best|worst|fastest|slowest|largest|smallest|most|least|average|compar\w+|better|percent\w*|difference|accuracy|score|than)\b/i) ? 1.35 : 1,
      figure: asks(/\b(?:fig|figure|plot|chart|diagram|graph|image|picture|drawing|photo)s?\b/i) ? 1.6 : 1,
      equation: asks(/\b(?:equation|formula|defin\w+|comput\w+|calculat\w+)\b/i) ? 1.3 : 0.8,
      code: asks(/\b(?:algorithm|code|listing|pseudocode)\b/i) ? 1.5 : 0.8,
      reference: asks(/\b(?:cit\w+|reference\w*|bibliography|author\w*|wrote|written|published|prior work|related work)\b/i) ? 1.5 : 0.5,
    };
    const N = this.entries.length;
    const out = this.map.passages.map((passage, i) => {
      const e = this.entries[i];
      let score = 0;
      for (const [t, weight] of wanted) {
        let n = e.counts.get(t) ?? 0;
        let near = 1;
        if (!n && t.length >= 5) {
          // "schedul" and "scheduler" are the same thing to a reader.
          for (const [own, c] of e.counts) if (own.length >= 5 && own.slice(0, 5) === t.slice(0, 5) && (own.startsWith(t) || t.startsWith(own))) n += c;
          near = 0.6;
        }
        if (!n) continue;
        const df = this.in.get(t) ?? 1;
        score += weight * near * Math.log(1 + (N - df + 0.5) / (df + 0.5)) * ((n * 2.2) / (n + 1.2 * (0.45 + (0.55 * e.length) / this.average)));
      }
      return { passage, score: score * (boost[passage.kind] ?? 1) };
    });
    // Asked for by name: "Table 2", "section 3.1", or a label.
    for (const o of out) {
      const own = /^(Table|Figure|Equations?|Section) ([\dA-Z.]+)/.exec(o.passage.name);
      for (const m of question.matchAll(/\b(table|tab|figure|fig|equation|eq|section|sec|chapter)s?\.?\s*\(?([A-Z]?\d+(?:\.\d+)*)/gi)) {
        const kind = m[1].slice(0, 3).toLowerCase();
        if (own && own[1].slice(0, 3).toLowerCase() === kind && own[2].replace(/\.$/, "") === m[2]) o.score += 40;
        if (/^(?:sec|cha)/.test(kind) && o.passage.kind !== "overview" && (o.passage.section === m[2] || o.passage.section.startsWith(`${m[2]} `) || o.passage.section.startsWith(`${m[2]}.`))) o.score += 25;
      }
      if (o.passage.label && question.includes(o.passage.label)) o.score += 40;
      if (o.passage.kind === "overview") o.score = asks(/\bhow many (?:\w+ )?(?:figures?|tables?|sections?|chapters?|references?|equations?|words|citations?)\b|\b(?:structure|outline|overview|table of contents)\b|\b(?:never|not|isn't|aren't|un)\s*cited\b|\buncited\b|\bwhich (?:sections?|chapters?)\b|\b(?:list|what|which) (?:\w+ ){0,3}(?:figures|tables|sections|chapters)\b|\bwithout (?:a )?descriptions?\b|\b(?:missing|undefined|broken) (?:labels?|references?|links?)\b|\btitle\b/i) ? 60 : 0;
    }
    if (asks(/\bsummar|\bwhat(?:'s| is| are)? (?:this|the|it|my) (?:\w+ )?about\b|\bmain (?:idea|point|contribution|finding|result|message)s?\b|\bcontributions?\b/i)) {
      let first = true;
      for (const o of out) {
        if (o.passage.section === "Abstract" || /\b(?:conclusion|summary)/i.test(o.passage.section)) o.score += 18;
        else if (first && /\bintroduction/i.test(o.passage.section)) [o.score, first] = [o.score + 14, false];
      }
      // Without an abstract, an introduction or a conclusion: how it begins, and what it has.
      if (!out.some((o) => o.score > 0)) {
        for (const o of out.filter((x) => x.passage.kind !== "overview" && x.passage.kind !== "reference").slice(0, 4)) o.score = 10;
        for (const o of out) if (o.passage.kind === "overview") o.score = 9;
      }
    }
    return out.filter((o) => o.score > 0).sort((a, b) => b.score - a.score);
  }

  /** What to give a model: the best places, and the tables and figures they refer to, within `room` characters. */
  gather(question: string, earlier = "", room = 4600): Passage[] {
    const found = this.find(question, earlier);
    if (!found.length) return [];
    const best = found[0].score;
    const out: Passage[] = [];
    let left = room;
    const take = (p: Passage) => {
      if (out.includes(p)) return;
      const size = Math.min(p.text.length, p.kind === "overview" ? 2600 : 1600) + p.name.length + 60;
      if (out.length && size > left) return;
      out.push(p);
      left -= size;
    };
    for (const { passage, score } of found) {
      if (out.length >= 7 || score < best * 0.22) break;
      take(passage);
      // One step along the references of the best few: the text says "see Table 2", the table has the number.
      if (out.length <= 3 && passage.kind === "text") for (const key of passage.refers) {
        const to = this.map.labels.get(key);
        if (to && to.kind !== "text") take(to);
      }
      // A sentence that runs into a formula isn't whole without it, nor a formula without what its letters mean.
      const at = this.map.passages.indexOf(passage);
      if (out.length <= 4) for (const near of [this.map.passages[at + 1], this.map.passages[at - 1]]) {
        if (near && near.file === passage.file && (near.kind === "equation") !== (passage.kind === "equation") && [near.kind, passage.kind].every((k) => k === "equation" || k === "text") && Math.min(Math.abs(near.line - passage.end), Math.abs(passage.line - near.end)) <= 1) take(near);
      }
    }
    return out;
  }
}

// ---- Tables, worked out exactly ----------------------------------------

const numberOf = (cell: string): number | null => {
  const m = /^[~≈<>]?\s*([-–+]?\d+(?:,\d{3})*(?:\.\d+)?)(?![\w.]*[A-Za-z]{3})/.exec(cell.trim());
  return m ? Number(m[1].replace(/,/g, "").replace("–", "-")) : null;
};
const short = (n: number) => String(Number(n.toPrecision(4)));

const percent = (part: number) => String(Math.round(part * 1000) / 10);

/** Papers write p50, people ask for the median. */
const titled = (column: string) => column.replace(/\bp50\b/gi, "$& (median)");

/**
 * What a table says that small models get wrong when they work it out themselves: the highest
 * and lowest of each column, and how two rows named in the question differ.
 */
export function tableFacts(t: TableData, question: string): string[] {
  const numeric = t.columns.map((_, k) => t.rows.filter((r) => numberOf(r[k]) !== null).length >= Math.max(2, t.rows.length * 0.6));
  const names = t.rows.map((r) => r.filter((c, k) => c && !numeric[k] && numberOf(c) === null).join(", ") || r[0]);
  const asked = new Set(terms(question));
  const inQuestion = (text: string) => {
    const own = terms(text);
    return own.length > 0 && own.every((w) => asked.has(w));
  };
  const facts: string[] = [];
  if (/\bhow many\b/i.test(question)) facts.push(`${t.rows.length} rows: ${names.join("; ")}`.slice(0, 300));
  let columns = t.columns.map((_, k) => k).filter((k) => numeric[k]);
  // The columns with most of the question's words; small words count too: "after" tells two columns apart.
  const said = new Set((question.toLowerCase().match(/\p{L}*\d+|\p{L}+/gu) ?? []).map(stem));
  const shared = t.columns.map((c) => new Set((titled(c).toLowerCase().match(/\p{L}*\d+|\p{L}{2,}/gu) ?? []).map(stem).filter((w) => said.has(w))).size);
  const most = Math.max(0, ...columns.map((k) => shared[k]));
  if (most) columns = columns.filter((k) => shared[k] === most);
  const rows = t.rows.map((_, i) => i).filter((i) => names[i].split(", ").some(inQuestion));
  for (const i of rows.slice(0, 3)) facts.push(`${names[i]}: ${columns.slice(0, 5).filter((k) => t.rows[i][k]).map((k) => `${titled(t.columns[k])} is ${t.rows[i][k]}`).join(", ")}`);
  // With two rows, those two are what a question compares.
  const pair = t.rows.length === 2 ? [0, 1] : rows;
  for (const k of columns.slice(0, 5)) {
    const values = t.rows.map((r, i) => ({ i, v: numberOf(r[k]) })).filter((x): x is { i: number; v: number } => x.v !== null).sort((a, b) => b.v - a.v);
    if (values.length < 2) continue;
    const column = titled(t.columns[k]) || `column ${k + 1}`;
    const all = (v: number) => values.filter((x) => x.v === v).map((x) => names[x.i]).join(" and ");
    facts.push(`${column}: highest is ${all(values[0].v)} with ${t.rows[values[0].i][k]}, lowest is ${all(values.at(-1)!.v)} with ${t.rows[values.at(-1)!.i][k]}`);
    if (/\b(?:rank\w*|order\w*|sort\w*|(?:best|worst|highest|lowest|fastest|slowest) to)\b/i.test(question)) facts.push(`${column}, from lowest to highest: ${[...values].reverse().map((x) => `${names[x.i]} ${t.rows[x.i][k]}`).join(", ")}`);
    if (pair.length === 2) {
      const [a, b] = pair.map((i) => numberOf(t.rows[i][k]));
      if (a !== null && b !== null && a !== b) {
        const by = Math.abs(a - b);
        facts.push(`${column}: ${names[pair[0]]} has ${t.rows[pair[0]][k]}, ${names[pair[1]]} has ${t.rows[pair[1]][k]}, so ${names[pair[0]]} is ${a > b ? "higher" : "lower"} by ${short(by)}${a > 0 && b > 0 ? ` (${names[pair[0]]} is ${percent(by / b)}% ${a > b ? "higher" : "lower"} than ${names[pair[1]]}; ${names[pair[1]]} is ${percent(by / a)}% ${a > b ? "lower" : "higher"} than ${names[pair[0]]})` : ""}`);
      }
    }
    if (/\b(?:average|mean)\b/i.test(question)) facts.push(`${column}: the average of the ${values.length} rows is ${short(values.reduce((n, x) => n + x.v, 0) / values.length)}`);
    if (/\b(?:total|sum|altogether|combined|whole|in all)\b/i.test(question)) facts.push(`${column}: the ${values.length} rows add up to ${short(values.reduce((n, x) => n + x.v, 0))}`);
  }
  return facts;
}
