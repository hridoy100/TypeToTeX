// Formulas in words, for reading aloud: "x squared plus y squared". Temml turns LaTeX into
// MathML, and the Speech Rule Engine says it by its ClearSpeak rules. Both load on first use.

export type Formula = (latex: string) => string;

/** The balanced {...} at `open`, without its braces. */
export function group(text: string, open: number): string | null {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}

const ONE = String.raw`(\{(?:[^{}]|\{[^{}]*\})*\}|\\[A-Za-z]+|[^\s{}\\])`;
const TRANSPOSE = String.raw`\\top|\\intercal|\\mathsf\s*(?:\{T\}|T)|\\mathrm\s*\{T\}|T`;
const BLACKBOARD = /\\mathbb\s*(?:\{([A-Z])\}|([A-Z]))/g;
const inner = (arg: string) => (arg.startsWith("{") ? arg.slice(1, -1) : arg);

const UNITS: Record<string, string> = { m: "meters", s: "seconds", A: "amps", V: "volts", W: "watts", F: "farads", g: "grams", L: "liters", l: "liters" };

/** LaTeX with words put in where papers mean more than the bare symbols say. */
export function worded(latex: string): string {
  let out = latex
    .replace(/\\(?:label|tag\*?)\s*\{[^{}]*\}|\\(?:nonumber|notag|limits|nolimits|displaystyle|textstyle|scriptstyle|allowbreak|centering)(?![A-Za-z])/g, "")
    .replace(/\\begin\s*\{(?:equation|displaymath|math)\*?\}|\\end\s*\{(?:equation|displaymath|math)\*?\}/g, "")
    .replace(/\\(begin|end)\s*\{(?:align|flalign|eqnarray|split)\*?\}/g, "\\$1{aligned}")
    .replace(/\\(begin|end)\s*\{alignat\*?\}(?:\s*\{\d+\})?/g, "\\$1{aligned}")
    .replace(/\\(begin|end)\s*\{(?:gather|multline)\*?\}/g, "\\$1{gathered}")
    .replace(/\\(?:bigg?|Bigg?)[lrm]?(?![A-Za-z])/g, "")
    .replace(/\\arg\s*\\(max|min)(?![A-Za-z])/g, "\\operatorname{arg$1}")
    // Numbers with a unit: "5 ms", not "5 times m s".
    .replace(/(\d)\s*(?:\\[,;: ]|~)?\s*\\(?:mathrm|text|textrm|unit)\s*\{\s*/g, "$1\\text{ ")
    .replace(/\\(?:SI|qty)\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_m, n: string, unit: string) => `${n}\\text{ ${unit.replace(/\\/g, " ")}}`)
    .replace(/\\mu\s*\\(?:mathrm|text|textrm)\s*\{\s*([msAVWFgLl])\s*\}/g, (_m, unit: string) => `\\text{ micro${UNITS[unit]}}`)
    .replace(/\^\s*(?:\{\s*\\circ\s*\}|\\circ(?![A-Za-z]))/g, "\\text{ degrees }")
    .replace(/\\mathbb\s*(?:\{E\}|E)\s*(?:_\s*(?:\{((?:[^{}]|\{[^{}]*\})*)\}|([A-Za-z])))?\s*(?=(?:\\left\s*)?\[)/g, (_m, long?: string, short?: string) => `\\text{the expected value ${long ?? short ? `over }${long ?? short}\\text{ ` : ""}of }`)
    // A transpose, not "to the T power".
    .replace(new RegExp(String.raw`\^\s*(?:\{\s*(?:${TRANSPOSE})\s*\}|(?:${TRANSPOSE})(?![A-Za-z]))`, "g"), "\\text{ transpose }")
    .replace(/\^\s*\{\s*\(([^(){}]*)\)\s*\}/g, "\\text{ superscript }$1\\text{ }")
    .replace(new RegExp(String.raw`\\vec\s*${ONE}`, "g"), (_m, a: string) => `\\text{vector }${inner(a)}`)
    .replace(new RegExp(String.raw`\\[dt]?binom\s*${ONE}\s*${ONE}`, "g"), (_m, a: string, b: string) => `${inner(a)}\\text{ choose }${inner(b)}`)
    .replace(/\\mathbb\s*(?:\{([A-Z])\}|([A-Z]))\s*\^\s*(?:\{((?:[^{}]|\{[^{}]*\})*)\}|([A-Za-z\d]))/g, (_m, a, b, long, short) => `\\text{${a ?? b} }${(long ?? short).replace(/\\times(?![A-Za-z])/g, "\\text{ by }")}`)
    .replace(/(?:\\left\s*)?(?:\\\||\\lVert(?![A-Za-z]))((?:(?!\\\||\\[lr]Vert)[\s\S])+?)(?:\\right\s*)?(?:\\\||\\rVert(?![A-Za-z]))(?:\s*_\s*(?:\{([^{}]*)\}|([A-Za-z\d])))?/g,
      (_m, x: string, long?: string, short?: string) => `\\text{the ${long ?? short ? `${(long ?? short)!.replace(/\\infty/, "infinity").replace(/[\\]/g, "")} ` : ""}norm of }${x}\\text{ }`)
    .replace(/^\s*\\sim(?![A-Za-z])/, "\\text{about }").replace(/\\sim(?![A-Za-z])/g, "\\text{ follows }")
    .replace(/\\approx(?![A-Za-z])/g, "\\text{ approximately }")
    .replace(/:\s*([^:]+?)\s*\\(?:to|rightarrow)(?![A-Za-z])/g, "\\text{ from }$1\\text{ to }")
    .replace(/\\mid(?![A-Za-z])|\\middle\s*\|/g, "\\text{ given }");
  // One bar inside brackets is a condition, p(y|x); two are an absolute value.
  out = out.replace(/([([])([^()[\]]*)([)\]])/g, (m, a: string, body: string, b: string) => (body.split("|").length === 2 && !/\\(?:left|right|[lr]vert)/.test(body) ? `${a}${body.replace("|", "\\text{ given }")}${b}` : m));
  // The conditions of a definition by cases.
  out = out.replace(/\\begin\{cases\}[\s\S]*?\\end\{cases\}/g, (m) => m.replace(/&\s*(?!\s*\\(?:text|mbox|textrm)\s*\{)/g, "&\\text{if }"));
  return out.replace(BLACKBOARD, (_m, a?: string, b?: string) => ("RNZQC".includes((a ?? b)!) ? `\\mathbb{${a ?? b}}` : `\\text{${a ?? b}}`)).trim();
}

/** What the rules say, in the words a colleague would use. */
export function plainly(speech: string): string {
  return speech
    .replace(/ˆ|\bcaret\b/g, "hat").replace(/\boverline\b/g, "bar").replace(/\bdot above\b/g, "dot")
    .replace(/\bcomma dot dot dot comma\b/g, "to").replace(/\bdot dot dot\b/g, "and so on")
    .replace(/\bright arrow\b/g, "to").replace(/\bpercent sign\b/g, "percent")
    .replace(/\bpartial differential\b/g, "partial").replace(/\bnabla\b/g, "gradient").replace(/\bcap (?=[A-Z]\b)/g, "").replace(/\bslash\b/g, "over")
    .replace(/\bof open paren (.*?) close paren/g, "of $1")
    .replace(/\b(\d+) lines Line 1: /g, "$1 lines. Line 1: ").replace(/ (Line|Case) (\d+): /g, ". $1 $2: ")
    .replace(/\bfrom (\S+) to to\b/g, "from $1 to")
    .replace(/\bright double arrow\b/g, "implies").replace(/\bleft arrow\b/g, "becomes").replace(/\blamda\b/g, "lambda")
    .replace(/\bis a member of\b/g, "in").replace(/\b(for all .{1,40}?) is (greater|less) than\b/g, "$1 $2 than")
    .replace(/\s+/g, " ").replace(/ ([.,;])/g, "$1").replace(/\.\./g, ".").trim();
}

let loading: Promise<Formula> | null = null;

/** Gets the rules ready. A formula they can't say gives an empty text. */
export function loadFormulas(): Promise<Formula> {
  return (loading ??= load().catch((e) => {
    loading = null;
    throw e;
  }));
}

async function load(): Promise<Formula> {
  // Without this the engine fetches its rules from the web as soon as it loads.
  const custom = async (locale: string) => {
    if (locale === "en") return JSON.stringify((await import("speech-rule-engine/lib/mathmaps/en.json")).default);
    if (locale === "base") return JSON.stringify((await import("speech-rule-engine/lib/mathmaps/base.json")).default);
    throw new Error(`No rules for ${locale}`);
  };
  (globalThis as { SREfeature?: object }).SREfeature = { custom };
  const [temml, engine] = await Promise.all([import("temml"), import("speech-rule-engine")]);
  const sre = "default" in engine ? (engine.default as unknown as typeof engine) : engine;
  await sre.setupEngine({ locale: "en", domain: "clearspeak", modality: "speech" });
  await sre.engineReady();
  const said = new Map<string, string>();
  return (latex) => {
    const known = said.get(latex);
    if (known !== undefined) return known;
    let out = "";
    try {
      out = plainly(sre.toSpeech(temml.default.renderToString(worded(latex), { xml: true, throwOnError: true, displayMode: /\\begin|\\\\/.test(latex) })));
    } catch {
      // Unfinished or unusual LaTeX: the caller reads it as text.
    }
    said.set(latex, out);
    return out;
  };
}
