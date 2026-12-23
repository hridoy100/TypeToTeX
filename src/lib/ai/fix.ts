// AI Fix: turn a compile error into a small, checked change to the source.
//
// Everything here is plain logic with no model or TeX in it, so it can be
// tested: known errors with a sure fix (a missing package) are handled by
// rules, other errors become a prompt for a small language model, and its
// reply becomes a change that the compiler then checks.
import { closingLine, openingLine, parseProblem, uncommented } from "../tex/structure";
import type { Diagnostic } from "../api";

/** A proposed change: replace lines `start`..`end` (1-based, inclusive) of `file`, and maybe load a package. */
export interface Proposal {
  file: string;
  start: number;
  end: number;
  /** The lines that were there when the change was made, to notice later edits. */
  original: string[];
  replacement: string[];
  /** Lines to add at the end of the file as well. */
  append?: string[];
  /** A package to load in the main document's preamble, or null. */
  usePackage: string | null;
  explanation: string;
  /** Where it came from: a built-in rule, the model fixing an error, or the model describing a figure. */
  source: "rule" | "model" | "description";
}

// ---- Missing packages -------------------------------------------------

/** Commands and the package that defines them, for "Undefined control sequence". */
const COMMAND_PACKAGES: Record<string, string> = {
  includegraphics: "graphicx", graphicspath: "graphicx", rotatebox: "graphicx", scalebox: "graphicx", resizebox: "graphicx",
  text: "amsmath", eqref: "amsmath", dfrac: "amsmath", tfrac: "amsmath", binom: "amsmath", numberwithin: "amsmath", DeclareMathOperator: "amsmath", boldsymbol: "amsmath", intertext: "amsmath", operatorname: "amsmath",
  mathbb: "amssymb", mathfrak: "amssymb", varnothing: "amssymb", leqslant: "amssymb", geqslant: "amssymb", blacksquare: "amssymb", therefore: "amssymb",
  url: "url", href: "hyperref", autoref: "hyperref", hypersetup: "hyperref", texorpdfstring: "hyperref",
  textcolor: "xcolor", color: "xcolor", colorbox: "xcolor", definecolor: "xcolor", rowcolor: "xcolor",
  toprule: "booktabs", midrule: "booktabs", bottomrule: "booktabs", cmidrule: "booktabs",
  multirow: "multirow", cline: "array", arraybackslash: "array",
  SI: "siunitx", si: "siunitx", num: "siunitx", qty: "siunitx", unit: "siunitx",
  tikz: "tikz", usetikzlibrary: "tikz", pgfmathsetmacro: "tikz",
  lipsum: "lipsum", blindtext: "blindtext",
  cref: "cleveref", Cref: "cleveref",
  captionof: "caption", captionsetup: "caption",
  subcaption: "subcaption", subcaptionbox: "subcaption",
  sout: "ulem", uline: "ulem",
  hl: "soul", st: "soul",
  todo: "todonotes", listoftodos: "todonotes",
  mathscr: "mathrsfs", bm: "bm",
  lstinputlisting: "listings", lstset: "listings",
  newgeometry: "geometry", restoregeometry: "geometry",
  FloatBarrier: "placeins",
  citep: "natbib", citet: "natbib",
  addbibresource: "biblatex", printbibliography: "biblatex", parencite: "biblatex", textcite: "biblatex",
  ding: "pifont", checkmark: "amssymb",
  euro: "eurosym", degree: "gensymb", celsius: "gensymb",
  xspace: "xspace", ensuremath: "amsmath",
  newtheorem: "amsthm", theoremstyle: "amsthm", qedhere: "amsthm",
  makecell: "makecell", diagbox: "diagbox",
  setstretch: "setspace", onehalfspacing: "setspace", doublespacing: "setspace",
  cancel: "cancel", bcancel: "cancel",
  enquote: "csquotes",
  pagestyle: "fancyhdr", fancyhead: "fancyhdr", fancyfoot: "fancyhdr",
  pgfplotsset: "pgfplots",
};

/** Environments and the package that defines them, for "Environment … undefined". */
const ENVIRONMENT_PACKAGES: Record<string, string> = {
  align: "amsmath", "align*": "amsmath", gather: "amsmath", "gather*": "amsmath", multline: "amsmath", "multline*": "amsmath", "equation*": "amsmath",
  split: "amsmath", aligned: "amsmath", cases: "amsmath", pmatrix: "amsmath", bmatrix: "amsmath", vmatrix: "amsmath", matrix: "amsmath", "flalign": "amsmath",
  proof: "amsthm",
  tikzpicture: "tikz", axis: "pgfplots",
  lstlisting: "listings",
  subfigure: "subcaption", subtable: "subcaption",
  longtable: "longtable", tabularx: "tabularx", tabulary: "tabulary",
  multicols: "multicol", "multicols*": "multicol",
  algorithm: "algorithm", algorithmic: "algpseudocode",
  wrapfigure: "wrapfig", wraptable: "wrapfig",
  landscape: "pdflscape", spacing: "setspace", comment: "comment",
  adjustbox: "adjustbox", framed: "framed", mdframed: "mdframed", tcolorbox: "tcolorbox",
  minted: "minted", forest: "forest", circuitikz: "circuitikz",
};

/** Packages the document loads with \usepackage or \RequirePackage. */
export function loadedPackages(source: string): string[] {
  const out: string[] = [];
  for (const m of stripComments(source).matchAll(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)) {
    for (const name of m[1].split(",")) if (name.trim()) out.push(name.trim());
  }
  return out;
}

/** The package that would define what this error says is missing, or null. */
/** Whether a package, or one that loads it (pgfplots loads tikz), is among those loaded. */
export function isLoaded(pkg: string, loaded: string[]): boolean {
  return (PROVIDED_BY[pkg] ?? [pkg]).some((p) => loaded.includes(p));
}

/** Files a document's preamble pulls in with \input or \include, where packages are often loaded. */
export function preambleInputs(main: string): string[] {
  const preamble = stripComments(main).split(/\\begin\s*\{document\}/)[0];
  return [...preamble.matchAll(/\\(?:input|include)\s*\{([^}]+)\}/g)].map((m) => (/\.\w+$/.test(m[1].trim()) ? m[1].trim() : `${m[1].trim()}.tex`));
}

export function missingPackage(d: Diagnostic): string | null {
  const env = /Environment (\S+?) undefined/.exec(d.message);
  if (env) return ENVIRONMENT_PACKAGES[env[1]] ?? null;
  if (/Undefined control sequence/.test(d.message)) {
    const near = /\(near "(.*)"\)\s*$/.exec(d.message)?.[1] ?? "";
    // TeX prints the line up to the point of the error, so the culprit is the last command.
    const cmds = [...near.matchAll(/\\([A-Za-z]+)/g)];
    const last = cmds.at(-1)?.[1];
    return last ? (COMMAND_PACKAGES[last] ?? null) : null;
  }
  return null;
}

/** The packages that the commands and environments in a piece of LaTeX come from. */
export function packagesUsed(text: string): string[] {
  const found = [
    ...[...text.matchAll(/\\begin\s*\{([^}]+)\}/g)].map((m) => ENVIRONMENT_PACKAGES[m[1]]),
    ...[...text.matchAll(/\\([A-Za-z]+)/g)].map((m) => (Object.hasOwn(COMMAND_PACKAGES, m[1]) ? COMMAND_PACKAGES[m[1]] : undefined)),
  ];
  return [...new Set(found.filter((p) => p !== undefined))];
}

/** Packages that provide each other's commands, so loading one counts for the other. */
const PROVIDED_BY: Record<string, string[]> = {
  graphicx: ["graphicx", "graphics"],
  xcolor: ["xcolor", "color"],
  amsmath: ["amsmath", "mathtools"],
  amssymb: ["amssymb", "amsfonts"],
  tikz: ["tikz", "pgfplots", "circuitikz"],
  url: ["url", "hyperref"],
};

/** The source with \usepackage{name} added at the end of the preamble, or null if there's no preamble. */
export function addPackage(source: string, name: string): string | null {
  const lines = source.split("\n");
  const begin = lines.findIndex((l) => /^\s*\\begin\{document\}/.test(l));
  if (begin < 0) return null;
  // After the last \usepackage line in the preamble, else just before \begin{document}.
  let at = begin;
  for (let i = begin - 1; i >= 0; i--) {
    if (/^\s*\\usepackage/.test(lines[i])) {
      at = i + 1;
      break;
    }
  }
  lines.splice(at, 0, `\\usepackage{${name}}`);
  return lines.join("\n");
}

/** A built-in fix for this error that needs no model, or null. */
export function ruleFix(d: Diagnostic, mainFile: string, mainSource: string, otherSources: string[] = []): Proposal | null {
  const pkg = missingPackage(d);
  if (!pkg) return null;
  const loaded = [mainSource, ...otherSources].flatMap(loadedPackages);
  if (isLoaded(pkg, loaded)) return null;
  if (!mainSource.includes("\\begin{document}")) return null;
  return {
    file: mainFile,
    start: 1,
    end: 0,
    original: [],
    replacement: [],
    usePackage: pkg,
    explanation: `This needs the ${pkg} package, which the document doesn't load. Adds \\usepackage{${pkg}} to the preamble.`,
    source: "rule",
  };
}

/**
 * For an environment that's never closed (or closed without being opened), put the missing
 * \end (or \begin) where the environment's content ends (or starts). What a figure, list or
 * other environment can hold decides where that is; TeX's check then confirms it.
 */
export function structureFix(d: Diagnostic, source: string | undefined): Proposal | null {
  const problem = parseProblem(d.message);
  if (!problem || !d.file || !d.line || source === undefined) return null;
  const lines = source.split("\n");
  const indent = (n: number) => /^\s*/.exec(lines[n - 1] ?? "")![0];
  const brief = (n: number) => {
    const t = (lines[n - 1] ?? "").trim();
    return t.length > 40 ? `${t.slice(0, 40)}…` : t;
  };
  if (problem.kind === "unclosed") {
    const after = closingLine(source, d.line, problem.env, problem.noticed ?? lines.length + 1);
    const why = problem.noticed ? `LaTeX only noticed at line ${problem.noticed}` : "LaTeX only noticed later";
    return {
      file: d.file,
      start: after + 1,
      end: after,
      original: [],
      replacement: [`${indent(d.line)}\\end{${problem.env}}`],
      usePackage: null,
      explanation: after === d.line
        ? `The ${problem.env} at line ${d.line} is never closed (${why}). Adds \\end{${problem.env}} right after it.`
        : `The ${problem.env} at line ${d.line} is never closed, so ${why}. Its content ends at line ${after} (${brief(after)}), so \\end{${problem.env}} goes after that.`,
      source: "rule",
    };
  }
  const before = openingLine(source, d.line, problem.env);
  return {
    file: d.file,
    start: before,
    end: before - 1,
    original: [],
    replacement: [`${indent(d.line)}\\begin{${problem.env}}`],
    usePackage: null,
    explanation: `\\end{${problem.env}} at line ${d.line} has no \\begin. The ${problem.env}'s content starts at line ${before} (${brief(before)}), so \\begin{${problem.env}} goes before that.`,
    source: "rule",
  };
}

// ---- Text outside the document ----------------------------------------

const NO_BEGIN = /^Missing \\begin\{document\}/;
const CLASS = /\\documentclass(?![A-Za-z])/;
const BEGIN = /\\begin\s*\{document\}/;
/** Preamble commands that lost their backslash, which TeX then reads as text. */
const BARE_COMMAND = /^(\s*)(usepackage|newcommand|renewcommand|newtheorem|title|author|date|geometry|hypersetup|definecolor|graphicspath|usetikzlibrary|pagestyle|setlength|bibliographystyle|input)(?=\s*[*[{])/;

/** A file with \documentclass and \begin{document}: one TeX can typeset by itself. */
export function isWholeDocument(source: string): boolean {
  const text = source.split("\n").map(uncommented).join("\n");
  return CLASS.test(text) && BEGIN.test(text);
}

/** Whether TeX says the main file isn't a document because it lacks \documentclass. */
export const lacksDocument = (d: Diagnostic, mainSource: string) => NO_BEGIN.test(d.message) && !CLASS.test(mainSource.split("\n").map(uncommented).join("\n"));

/**
 * TeX met text before \begin{document}. Either the file is only a piece of a document and gets
 * the lines that make it one, or \begin{document} is missing, or the text is in the preamble
 * and moves below it.
 */
export function documentFix(d: Diagnostic, mainFile: string, texts: Record<string, string>): Proposal | null {
  const source = texts[mainFile];
  if (!NO_BEGIN.test(d.message) || source === undefined) return null;
  const lines = source.split("\n");
  const code = lines.map(uncommented);
  const begin = code.findIndex((l) => BEGIN.test(l));
  const ending = code.some((l) => /\\end\s*\{document\}/.test(l)) ? [] : ["\\end{document}"];
  const base = { file: mainFile, usePackage: null, source: "rule" as const };

  if (!code.some((l) => CLASS.test(l))) {
    if (begin >= 0) return null;
    // Packages it loads itself stay above \begin{document}.
    const head = code.reduce((n, l, i) => (/^\s*\\usepackage(?![A-Za-z])/.test(l) ? i + 1 : n), 0);
    const loaded = loadedPackages(source);
    const packages = packagesUsed(source).filter((p) => !isLoaded(p, loaded));
    const kind = /\\chapter(?![A-Za-z])/.test(code.join("\n")) ? "report" : "article";
    return {
      ...base,
      start: 1,
      end: head,
      original: lines.slice(0, head),
      replacement: [`\\documentclass{${kind}}`, ...lines.slice(0, head), ...packages.map((p) => `\\usepackage{${p}}`), "\\begin{document}"],
      append: ending,
      explanation: `${mainFile} has only text, without the lines every LaTeX document needs. Adds \\documentclass and \\begin{document} at the top and \\end{document} at the end.`,
    };
  }

  const inMain = d.file === mainFile && !!d.line;
  if (inMain && (begin < 0 || d.line! - 1 < begin)) {
    const line = lines[d.line! - 1] ?? "";
    const bare = BARE_COMMAND.exec(line);
    if (bare) {
      return { ...base, start: d.line!, end: d.line!, original: [line], replacement: [line.replace(BARE_COMMAND, "$1\\$2")], explanation: `${bare[2]} at line ${d.line} has lost its backslash, so TeX reads it as text.` };
    }
  }
  if (begin < 0) {
    if (!inMain) return null;
    return { ...base, start: d.line!, end: d.line! - 1, original: [], replacement: ["\\begin{document}"], append: ending, explanation: `The text starts at line ${d.line}, but there's no \\begin{document} before it.${ending.length ? " Adds that, and \\end{document} at the end." : ""}` };
  }

  // Text above \begin{document}: the paragraph, or the line that brings in the file with it.
  let from = inMain ? d.line! - 1 : -1;
  if (!inMain && d.file) {
    if (/\\(usepackage|(re)?newcommand|def)(?![A-Za-z])/.test(texts[d.file] ?? "")) return null;
    const name = d.file.replace(/\.tex$/, "");
    from = code.findIndex((l, i) => i < begin && [...l.matchAll(/\\(?:input|include)\s*\{([^}]*)\}/g)].some((m) => m[1].trim().replace(/^\.\//, "").replace(/\.tex$/, "") === name));
  }
  if (from < 0 || from >= begin || !code[from].trim()) return null;
  let to = from + 1;
  const isText = (l: string) => !!l.trim() && !/^\s*\\/.test(l);
  if (inMain && isText(code[from])) while (to < begin && isText(code[to])) to++;
  const moved = lines.slice(from, to);
  return {
    ...base,
    start: from + 1,
    end: begin + 1,
    original: lines.slice(from, begin + 1),
    replacement: [...lines.slice(to, begin + 1), ...moved],
    explanation: `${to - from > 1 ? `Lines ${from + 1}–${to} are` : `Line ${from + 1} is`} above \\begin{document}, where only settings can go. Moves ${to - from > 1 ? "them" : "it"} to just below.`,
  };
}

// ---- TikZ libraries --------------------------------------------------

/** TikZ keys, shapes and arrow tips, and the library that defines them. */
const TIKZ_KEYS: Array<[RegExp, string]> = [
  [/^(above|below|left|right)( (left|right))?$|^on grid$|^base (left|right)$|^mid (left|right)$/, "positioning"],
  [/^(diamond|trapezium|regular polygon|regular polygon sides|star|star points|cylinder|semicircle|isosceles triangle|kite|dart|circular sector)$/, "shapes.geometric"],
  [/^(rounded rectangle|chamfered rectangle|cross out|strike out|ellipse split)$/, "shapes.misc"],
  [/^(rectangle split|rectangle split parts|circle split|circle solidus|rectangle split horizontal)$/, "shapes.multipart"],
  [/^(single arrow|double arrow|arrow box)$/, "shapes.arrows"],
  [/^(cloud|starburst|signal|tape|magnetic tape|cloud puffs)$/, "shapes.symbols"],
  [/^(rectangle callout|ellipse callout|cloud callout|callout absolute pointer|callout relative pointer)$/, "shapes.callouts"],
  [/^fit$/, "fit"],
  [/^(on background layer|show background rectangle|background rectangle|framed)$/, "backgrounds"],
  [/^(matrix of nodes|matrix of math nodes)$/, "matrix"],
  [/^(drop shadow|circular drop shadow|copy shadow|double copy shadow)$/, "shadows"],
  [/^(pattern|pattern color)$/, "patterns"],
  [/^(fill opacity fade|path fading|fit fading)$/, "fadings"],
  [/^(mindmap|concept|concept color|grow cyclic)$/, "mindmap"],
  [/^(spy using outlines|spy using overlays|magnification|spy)$/, "spy"],
  [/^(through)$/, "through"],
  [/^(intersection|name intersections|name path)$/, "intersections"],
  [/^(automata|state|initial|accepting|initial text)$/, "automata"],
  [/^(-?stealth'|latex'|triangle 45|triangle 60|triangle 90)$/, "arrows"],
];

const ARROWS_META = /^(Stealth|Latex|Triangle|Kite|Square|Circle|Diamond|Ellipse|To|Bar|Hooks|Straight Barb|Arc Barb|Tee Barb|Classical TikZ Rightarrow|Computer Modern Rightarrow|Rays|Bracket|Parenthesis)$/;

/** The TikZ library an error says is missing, from TikZ's own wording. */
export function missingTikzLibrary(d: Diagnostic): string | null {
  const m = d.message;
  // "right=2cm of a": without positioning, "of" is read as maths.
  if (/Unknown operator `o' or `of'/.test(m)) return "positioning";
  const decoration = /I do not know the decoration `([^']+)'/.exec(m);
  if (decoration) {
    const name = decoration[1];
    if (/^(brace|ticks|expanding waves|waves|border|show path construction|crosses|triangles)$/.test(name)) return "decorations.pathreplacing";
    if (/^(zigzag|saw|random steps|straight zigzag|bent|snake|coil|bumps)$/.test(name)) return "decorations.pathmorphing";
    if (/^(text along path)$/.test(name)) return "decorations.text";
    if (/^(markings)$/.test(name)) return "decorations.markings";
    return null;
  }
  if (/I do not know the key '\/tikz\/decoration\/|key '\/tikz\/postaction'/.test(m)) return null;
  const tip = /Unknown arrow tip kind '([^']+)'/.exec(m);
  if (tip) return ARROWS_META.test(tip[1].trim()) ? "arrows.meta" : null;
  const shape = /I do not know the shape `([^']+)'|No shape named `([^']+)' is known|Unknown shape ``([^']+?)\.?''/.exec(m);
  const key = /I do not know the key '\/tikz\/([^'=]+?)'/.exec(m);
  const name = (shape?.[1] ?? shape?.[2] ?? shape?.[3] ?? key?.[1])?.trim();
  if (!name) return null;
  for (const [re, lib] of TIKZ_KEYS) if (re.test(name)) return lib;
  return null;
}

/** TikZ libraries a source loads. */
export function loadedTikzLibraries(source: string): string[] {
  const out: string[] = [];
  for (const m of stripComments(source).matchAll(/\\use(?:tikz|pgf)library\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)) {
    out.push(...m[1].split(",").map((s) => s.trim()).filter(Boolean));
  }
  return out;
}

/** Load the TikZ library an error says is missing: after the other libraries, else after TikZ. */
export function tikzLibraryFix(d: Diagnostic, mainFile: string, mainSource: string, otherSources: string[] = []): Proposal | null {
  const lib = missingTikzLibrary(d);
  if (!lib) return null;
  if ([mainSource, ...otherSources].flatMap(loadedTikzLibraries).includes(lib)) return null;
  const lines = mainSource.split("\n");
  const begin = lines.findIndex((l) => /^\s*\\begin\s*\{document\}/.test(l));
  if (begin < 0) return null;
  const last = (re: RegExp) => {
    for (let i = begin - 1; i >= 0; i--) if (re.test(lines[i].replace(/(^|[^\\])%.*$/, "$1"))) return i;
    return -1;
  };
  // 0-based line to insert after: the last \usetikzlibrary, else the line loading TikZ.
  let after = last(/\\usetikzlibrary/);
  if (after < 0) after = last(/\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\b(tikz|pgfplots|circuitikz|tikz-cd|pgf)\b/);
  if (after < 0) after = begin - 1;
  const why = /`of'/.test(d.message)
    ? `"right=… of a" and the like come from TikZ's positioning library, which the document doesn't load: without it, "of" is read as maths.`
    : `This comes from TikZ's ${lib} library, which the document doesn't load.`;
  return {
    file: mainFile,
    start: after + 2,
    end: after + 1,
    original: [],
    replacement: [`\\usetikzlibrary{${lib}}`],
    usePackage: null,
    explanation: `${why} Adds \\usetikzlibrary{${lib}} to the preamble.`,
    source: "rule",
  };
}

// ---- A missing } where the argument is plain to see -------------------

/** Commands whose argument is one line of text: a heading, a label or a reference. */
const ONE_LINE = /^\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph|label|ref|eqref|cref|Cref|autoref|pageref|cite[pt]?|url|input|include)\*?$/;
/** Commands whose argument is a file name, which ends at the first space. */
const PATH_ARG = /^\\(includegraphics|input|include|includepdf)\*?$/;

/**
 * Close the argument of a command whose } is missing, when where it should end is clear:
 * a heading or label ends with its line, a file name at the first space or command.
 */
export function braceFix(d: Diagnostic, source: string | undefined): Proposal | null {
  if (!d.file || !d.line || source === undefined) return null;
  const m = /use of (\\[A-Za-z@]+\*?)|before (\\[A-Za-z@]+\*?)\s+was complete/.exec(d.message);
  const cmd = m?.[1] ?? m?.[2];
  if (!cmd || !(ONE_LINE.test(cmd) || PATH_ARG.test(cmd))) return null;
  const lines = source.split("\n");
  const text = lines[d.line - 1] ?? "";
  const at = new RegExp(`${cmd.replace(/[\\*]/g, "\\$&")}(?![A-Za-z@])\\s*(\\[[^\\]]*\\]\\s*)?\\{`).exec(text);
  if (!at) return null;
  const open = at.index + at[0].length;
  // Already balanced on this line: the missing } is somewhere else.
  let depth = 1;
  const code = text.replace(/(^|[^\\])%.*$/, "$1");
  for (let i = open; i < code.length; i++) {
    if (code[i] === "\\") i++;
    else if (code[i] === "{") depth++;
    else if (code[i] === "}" && --depth === 0) return null;
  }
  if (depth !== 1) return null;
  let close: number;
  if (PATH_ARG.test(cmd)) {
    const end = /[\s\\]/.exec(code.slice(open));
    close = end ? open + end.index : code.trimEnd().length;
    if (close === open) return null;
  } else {
    close = code.trimEnd().length;
  }
  const fixed = `${text.slice(0, close)}}${text.slice(close)}`;
  const what = PATH_ARG.test(cmd) ? "the file name" : "the line";
  return {
    file: d.file,
    start: d.line,
    end: d.line,
    original: [text],
    replacement: [fixed],
    usePackage: null,
    explanation: `The { after ${cmd} on line ${d.line} is never closed, so TeX read on to the end of the ${/File ended/.test(d.message) ? "file" : "paragraph"}. Adds the } at the end of ${what}.`,
    source: "rule",
  };
}

// ---- Missing files ------------------------------------------------------

const MISSING_FILE = /File `([^']+)' not found/;
const IMAGE_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".eps", ".svg"];

/** The file a "File `x' not found" error names, unless it's a package or class (a different problem). */
export function missingFile(d: Diagnostic): string | null {
  const name = MISSING_FILE.exec(d.message)?.[1] ?? null;
  return name && !/\.(sty|cls|clo|def|cfg|fd)$/.test(name) ? name : null;
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const dirName = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const stem = (name: string) => (/\.[A-Za-z0-9]+$/.test(name) ? name.slice(0, name.lastIndexOf(".")) : name);
const extension = (name: string) => (/\.[A-Za-z0-9]+$/.test(name) ? name.slice(name.lastIndexOf(".")).toLowerCase() : "");

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/**
 * Project files that may be the one TeX couldn't find, best first: the same name in another
 * folder, the same name with another image extension, or a name a typo apart. Among several,
 * a folder the document already takes files from comes first.
 */
export function fileCandidates(wanted: string, files: string[], texts: string[] = []): string[] {
  const want = baseName(wanted).toLowerCase();
  const wantStem = stem(want);
  const wantExt = extension(want);
  const sameKind = (f: string) => {
    const ext = extension(f);
    return !wantExt || ext === wantExt || (IMAGE_EXTENSIONS.includes(wantExt) && IMAGE_EXTENSIONS.includes(ext));
  };
  const score = (f: string): number | null => {
    const name = baseName(f).toLowerCase();
    if (name === want) return 0;
    if (!sameKind(f)) return null;
    if (stem(name) === wantStem) return 1;
    const far = editDistance(stem(name), wantStem);
    return far <= Math.max(1, Math.floor(wantStem.length / 8)) ? 1 + far : null;
  };
  // Folders the document already uses, from paths in \includegraphics, \input and the like.
  const used = new Map<string, number>();
  for (const text of texts) {
    for (const m of stripComments(text).matchAll(/\\(?:includegraphics|input|include|includesvg|includepdf)\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g)) {
      const dir = dirName(m[1].trim());
      if (dir) used.set(dir, (used.get(dir) ?? 0) + 1);
    }
  }
  return files
    .map((f) => ({ f, s: score(f) }))
    .filter((c): c is { f: string; s: number } => c.s !== null && c.f !== wanted)
    .sort((a, b) => a.s - b.s || (used.get(dirName(b.f)) ?? 0) - (used.get(dirName(a.f)) ?? 0) || a.f.localeCompare(b.f))
    .map((c) => c.f);
}

/** A path as the document should write it: relative to the main file's folder. */
function relativeTo(mainFile: string, path: string): string {
  const base = dirName(mainFile);
  if (!base) return path;
  const from = base.split("/");
  const to = path.split("/");
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return [...Array(from.length - same).fill(".."), ...to.slice(same)].join("/");
}

/**
 * For a file TeX couldn't find, the same file found elsewhere in the project, written into
 * the line that asked for it. Null when no project file fits: the model can't know better.
 */
export function missingFileFix(d: Diagnostic, source: string | undefined, files: string[], mainFile: string, texts: string[] = []): Proposal | null {
  const wanted = missingFile(d);
  if (!wanted || !d.file || !d.line || source === undefined) return null;
  const lines = source.split("\n");
  const line = lines[d.line - 1] ?? "";
  // The argument as written: with or without its extension.
  const args = [...line.matchAll(/\{([^{}]+)\}/g)].map((m) => ({ text: m[1], at: (m.index ?? 0) + 1 }));
  const written = args.find((a) => a.text.trim() === wanted) ?? args.find((a) => stem(a.text.trim()) === stem(wanted)) ?? args.find((a) => baseName(stem(a.text.trim())) === baseName(stem(wanted)));
  if (!written) return null;
  const candidates = fileCandidates(wanted, files, texts);
  if (!candidates.length) return null;
  const found = candidates[0];
  let path = relativeTo(mainFile, found);
  // Keep the extension off if the document left it off and TeX's default finds it.
  if (!extension(written.text.trim()) && [...IMAGE_EXTENSIONS, ".tex"].includes(extension(found))) path = stem(path);
  const fixed = line.slice(0, written.at) + path + line.slice(written.at + written.text.length);
  const others = candidates.slice(1, 3);
  const what = baseName(found) === baseName(wanted) ? `is at ${found}` : `isn't in the project; the closest file is ${found}`;
  return {
    file: d.file,
    start: d.line,
    end: d.line,
    original: [line],
    replacement: [fixed],
    usePackage: null,
    explanation: `${baseName(wanted)} ${what}.${others.length ? ` Other files that might be meant: ${others.join(", ")}.` : ""}`,
    source: "rule",
  };
}

/** The lines a model needs to see for a structure problem: the whole environment, up to where it broke. */
export function structureExcerpt(d: Diagnostic, source: string): Excerpt | null {
  const problem = parseProblem(d.message);
  if (!problem || !d.line) return null;
  if (problem.kind === "unclosed") {
    const span = Math.min(Math.max((problem.noticed ?? d.line + 12) - d.line, 3), 30);
    return excerpt(source, d.line, 1, span);
  }
  return excerpt(source, d.line, 15, 1);
}

// ---- Prompting the model ----------------------------------------------

/** Lines around the error that the model is shown and may rewrite. */
export const BEFORE = 4;
export const AFTER = 3;

export interface Excerpt {
  start: number;
  end: number;
  lines: string[];
}

export function excerpt(source: string, line: number, before = BEFORE, after = AFTER): Excerpt {
  const all = source.split("\n");
  const at = Math.min(Math.max(1, line), all.length);
  const start = Math.max(1, at - before);
  const end = Math.min(all.length, at + after);
  return { start, end, lines: all.slice(start - 1, end) };
}

// The reply is plain text with a fenced block, not JSON: LaTeX inside JSON
// strings is easily mangled (\t, \f, \b and \n begin \textbf, \frac, \begin
// and \newline), and small models write a code block more reliably anyway.
export const SYSTEM_PROMPT = `You fix LaTeX compile errors.
You are given an error from the LaTeX log, what it usually means, the line to fix, and the lines around it.
Answer in exactly this form:

` + "```latex" + `
<the corrected line>
` + "```" + `
Explanation: <one short sentence saying what was wrong>
Package: <a package to load with \\usepackage, or none>

Rules:
- Write only the corrected line. If the fix needs a line added or removed next to it, write those lines too, in order.
- The corrected line must differ from the original: copying it unchanged is never right.
- Change as little as possible. Keep the author's wording and spacing.
- Never add \\documentclass, \\begin{document} or a preamble.
- If a package is missing, name it after "Package:" and write the line unchanged.

Example. Error: Undefined control sequence. (near "See \\textti")
Line to fix: See \\textti{Nature} for details.
Answer:
` + "```latex" + `
See \\textit{Nature} for details.
` + "```" + `
Explanation: \\textti is a misspelling of \\textit.
Package: none`;

/** What common TeX errors usually mean, to point a small model the right way. */
const ADVICE: Array<[RegExp, string]> = [
  [/^\\begin\{[^}]+\} is never closed/, "The environment has no \\end, so LaTeX reads everything after it as part of it. Add the \\end{...} on its own line right after the last line that belongs to the environment (for a figure, its last \\caption, \\label or \\includegraphics line; for a list, its last \\item), before any new section, figure or paragraph of text."],
  [/^\\end\{[^}]+\} has no matching \\begin/, "An \\end{...} with no \\begin{...} before it. Add the \\begin{...} on its own line before the environment's first line, or remove the \\end if it doesn't belong."],
  [/^Missing \$ inserted/, "A math-only character or command (such as ^, _, \\alpha or \\frac) is in ordinary text, or a $ is missing. Put the math between $ and $. If it's ordinary text, such as a file name, escape the character: \\_ or \\^{}."],
  [/^Misplaced alignment tab character &/, "An & outside a table. In text, write \\&."],
  [/^You can't use `macro parameter character #'/, "A # in text. Write \\#."],
  [/^Extra alignment tab has been changed to \\cr/, "A table row has more cells (separated by &) than the table has columns. Remove the extra cell, or add a column to the \\begin{tabular}{...} spec."],
  [/^Lonely \\item/, "An \\item outside a list. Put it inside \\begin{itemize} ... \\end{itemize}, or remove the \\item."],
  [/^There's no line here to end/, "A \\\\ line break at the start of a paragraph, where there's no line to end. Remove the \\\\."],
  [/^Something's wrong--perhaps a missing \\item/, "Text in a list before any \\item. Start the line with \\item."],
  [/^\\caption outside float/, "A \\caption outside a figure or table. Put it inside \\begin{figure} ... \\end{figure}, or remove it."],
  [/^Double (subscript|superscript)/, "Two _ or ^ in a row, such as x_1_2. Group them with braces: x_{1_2} or x_{12}."],
  [/^Too many \}'s/, "There's a } with no matching {. Remove the extra }."],
  [/^Undefined control sequence/, "A command that doesn't exist, usually a misspelling of a real one. Fix the spelling."],
  [/^Environment .* undefined/, "An environment name that doesn't exist, usually a misspelling. Fix it in both \\begin and \\end."],
  [/ended by \\end\{/, "The \\begin{...} and \\end{...} names don't match, or an environment isn't closed. Make the \\end match the \\begin, or add the missing \\end."],
  [/^File ended while scanning use of/, "A { is never closed. Add the missing } where the argument should end."],
  [/^Paragraph ended before .* was complete/, "A { is never closed before the paragraph ends. Add the missing }."],
  [/^Missing \} inserted/, "Braces or $ signs don't balance. Add the missing } or remove an extra {."],
  [/^Extra \}, or forgotten \$/, "A } or $ is out of place. Balance the braces and the $ signs."],
  [/^Missing \\right\. inserted/, "A \\left( has no matching \\right). Add \\right) (or \\right. for none)."],
  [/^Extra \\right/, "A \\right has no matching \\left. Add the \\left or remove the \\right."],
  [/^Illegal unit of measure/, "A length without a unit, such as \\vspace{1}. Add a unit: pt, cm, mm, in or em."],
  [/^Missing number, treated as zero/, "A number or length is missing where one is needed, such as an empty \\vspace{}."],
  [/^Display math should end with \$\$/, "$$ signs don't balance. Close the display math, or use \\[ ... \\]."],
  [/^Missing \\begin\{document\}/, "Text before \\begin{document}. Move it into the document or remove it."],
  [/^Bad math environment delimiter/, "\\[ and \\] or \\( and \\) don't match, or one is used inside math."],
  [/^Undefined tab position|^Misplaced \\(noalign|cr)/, "A table or \\hline is out of place, often a missing \\\\ at the end of the row before it."],
];

export function adviceFor(d: Diagnostic): string | null {
  return ADVICE.find(([re]) => re.test(d.message))?.[1] ?? null;
}

/**
 * The line to show the model as the one to fix: the error's line, or for
 * errors TeX reports at the blank line ending a paragraph ("Missing $
 * inserted"), the last line of that paragraph.
 */
export function focusLine(ex: Excerpt, line: number): number {
  let at = Math.min(Math.max(line, ex.start), ex.end);
  while (at > ex.start && !ex.lines[at - ex.start].trim()) at--;
  return at;
}

export function userPrompt(d: Diagnostic, file: string, ex: Excerpt, packages: string[], previous?: { reply: string; error: string }): string {
  const at = focusLine(ex, d.line ?? ex.start);
  const advice = adviceFor(d);
  const parts = [
    `Error in ${file}${d.line ? ` at line ${d.line}` : ""}: ${d.message}`,
    ...(advice ? [`What it usually means: ${advice}`] : []),
    `Packages loaded: ${packages.length ? packages.join(", ") : "none"}`,
    "",
    `The line to fix (line ${at}):`,
    "```latex",
    ex.lines[at - ex.start],
    "```",
    "",
    `The lines around it (${ex.start} to ${ex.end}), for context only:`,
    "```latex",
    ex.lines.join("\n"),
    "```",
  ];
  if (previous) {
    const tried = parseReply(previous.reply)?.fixed.trim();
    if (tried) parts.push("", "Your previous answer was:", "```latex", tried, "```");
    parts.push(`It did not work: ${previous.error}`, "Try a different fix.");
  }
  const problem = parseProblem(d.message);
  if (problem) {
    // A missing \end or \begin is a line to add, not a line to change: ask for the whole block back.
    const where = problem.kind === "unclosed"
      ? `with \\end{${problem.env}} added on its own line right after the last line that belongs to the ${problem.env}`
      : `with \\begin{${problem.env}} added on its own line before the ${problem.env}'s first line`;
    parts.push("", `Now write lines ${ex.start} to ${ex.end} again, unchanged except ${where}.`);
  } else {
    parts.push("", `Now write the corrected line ${at}. It must differ from the original.`);
  }
  return parts.join("\n");
}

export interface Reply {
  explanation: string;
  /** The corrected lines; may leave out unchanged lines around them. */
  fixed: string;
  package: string;
}

/** Read the model's reply: the first code block, and the Explanation and Package lines. */
export function parseReply(text: string): Reply | null {
  text = text.replace(/\r\n/g, "\n");
  const block = /```[^\n]*\n([\s\S]*?)(?:\n```|$)/.exec(text);
  let fixed: string;
  let after: string;
  if (block) {
    fixed = block[1];
    after = text.slice((block.index ?? 0) + block[0].length);
  } else {
    // No code block: small models sometimes answer with the bare lines. Take
    // everything before the Explanation line; lining it up with the source
    // later throws it away if it's prose.
    const at = text.search(/^\s*(explanation|package)\s*:/im);
    fixed = at >= 0 ? text.slice(0, at) : text;
    after = at >= 0 ? text.slice(at) : "";
    if (!fixed.trim()) return null;
  }
  const said = /explanation\s*:\s*(.+)/i.exec(after)?.[1] ?? /explanation\s*:\s*(.+)/i.exec(text)?.[1] ?? "";
  // Some models put both answers on one line.
  const explanation = said.replace(/\s*package\s*:.*$/i, "").trim();
  const pkg = /package\s*:\s*\\?(?:usepackage\s*(?:\[[^\]]*\])?\{)?([A-Za-z][\w-]*)/i.exec(after)?.[1] ?? "";
  return { explanation, fixed, package: /^none$/i.test(pkg) ? "" : pkg };
}

/** Longest change a model may make, in lines, before it's taken as a rewrite rather than a fix. */
const MAX_CHANGED_LINES = 6;

/** How alike two lines are, 0..1 (edit distance, ignoring the indentation). */
export function similarity(a: string, b: string): number {
  a = a.trim();
  b = b.trim();
  if (a === b) return 1;
  const n = a.length;
  const m = b.length;
  if (!n || !m) return 0;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const row = [i];
    for (let j = 1; j <= m; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return 1 - prev[m] / Math.max(n, m);
}

/** An edited line keeps the original's indentation: models often drop or change it. */
function keepIndent(original: string, edited: string): string {
  const indent = /^\s*/.exec(original)![0];
  return indent + edited.trimStart();
}

/** Two lines this alike are the same line, edited. */
const SAME_LINE = 0.5;
/** Preference for pairing a reply line with the line the model was asked to fix. */
const FOCUS_BONUS = 0.3;
/** Cost of a line the model added or dropped in the middle of what it returned. */
const GAP = 0.6;

type Step = { kind: "same" | "edit"; o: number; f: number } | { kind: "drop"; o: number } | { kind: "add"; f: number };

/**
 * Line up the model's lines with the excerpt. Lines it left out before and
 * after what it returned are context it didn't repeat, not deletions.
 */
export function align(original: string[], fixed: string[], focus = -1): Step[] {
  const n = original.length;
  const m = fixed.length;
  const NONE = -1e9;
  // score[i][j]: best alignment of original[0..i) with fixed[0..j), where original lines before the first match are free.
  const score = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(NONE));
  const from = Array.from({ length: n + 1 }, () => new Array<string>(m + 1).fill(""));
  for (let i = 0; i <= n; i++) {
    score[i][0] = 0;
    from[i][0] = i ? "skip" : "";
  }
  for (let i = 0; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      let best = NONE;
      let how = "";
      if (i > 0) {
        // A document's frame is never edited, only kept; the line the model was asked about is the likeliest match.
        const frame = FRAME.test(original[i - 1]) && original[i - 1].trim() !== fixed[j - 1].trim();
        // \begin{x} and \end{x} look alike but are never edits of each other.
        const opposite = /^\s*\\begin\{/.test(original[i - 1]) !== /^\s*\\begin\{/.test(fixed[j - 1]) && /^\s*\\(begin|end)\{/.test(original[i - 1]) && /^\s*\\(begin|end)\{/.test(fixed[j - 1]);
        const sim = frame || opposite ? 0 : similarity(original[i - 1], fixed[j - 1]);
        const bonus = i - 1 === focus && sim < 1 ? FOCUS_BONUS : 0;
        if (sim >= SAME_LINE && score[i - 1][j - 1] > NONE && score[i - 1][j - 1] + sim + bonus > best) {
          best = score[i - 1][j - 1] + sim + bonus;
          how = "pair";
        }
        if (score[i - 1][j] > NONE && score[i - 1][j] - GAP > best) {
          best = score[i - 1][j] - GAP;
          how = "drop";
        }
      }
      if (score[i][j - 1] > NONE && score[i][j - 1] - GAP > best) {
        best = score[i][j - 1] - GAP;
        how = "add";
      }
      score[i][j] = best;
      from[i][j] = how;
    }
  }
  // Original lines after the last one the model returned are free too.
  let end = 0;
  for (let i = 1; i <= n; i++) if (score[i][m] > score[end][m]) end = i;
  const steps: Step[] = [];
  let i = end;
  let j = m;
  while (j > 0 || (i > 0 && from[i][j] !== "skip" && from[i][j] !== "")) {
    const how = from[i][j];
    if (how === "pair") {
      // Only the indentation differs: the line is kept as it is (an edit keeps the original indentation anyway).
      steps.push({ kind: original[i - 1].trim() === fixed[j - 1].trim() ? "same" : "edit", o: i - 1, f: j - 1 });
      i--;
      j--;
    } else if (how === "drop") {
      steps.push({ kind: "drop", o: i - 1 });
      i--;
    } else if (how === "add") {
      steps.push({ kind: "add", f: j - 1 });
      j--;
    } else break;
  }
  return steps.reverse();
}

/** Lines that frame a whole document, which models echo around their fix. */
const FRAME = /^\s*\\(documentclass|begin\{document\}|end\{document\})/;
const USEPACKAGE = /^\s*\\usepackage\s*(?:\[[^\]]*\])?\{([A-Za-z][\w-]*)\}\s*(%.*)?$/;

/**
 * Turn a reply into proposals over the excerpt, narrowed to the lines that
 * changed. When the reply changes several separate places, the first
 * proposal is just the place nearest the error, and the last is all of them:
 * models like to tidy unrelated lines, and the smallest change that works is
 * the one to offer. Empty when it changes nothing or far too much.
 */
export function proposalsFromReply(reply: Reply, file: string, ex: Excerpt, errorLine: number | null = null): Proposal[] {
  let pkg = /^[A-Za-z][\w-]*$/.test(reply.package) ? reply.package : null;
  const source = new Set(ex.lines.map((l) => l.trim()));
  const fixed: string[] = [];
  for (const line of reply.fixed.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "").split("\n")) {
    // Stray code fences from replies that nest or repeat them.
    if (/^\s*```/.test(line)) continue;
    if (source.has(line.trim())) {
      fixed.push(line);
      continue;
    }
    // A document frame that isn't in these lines was echoed, not meant.
    if (FRAME.test(line)) continue;
    // A \usepackage line added to the body belongs in the preamble.
    const use = USEPACKAGE.exec(line);
    if (use) {
      pkg ??= use[1];
      continue;
    }
    fixed.push(line);
  }
  const explanation = reply.explanation || "Suggested fix.";
  const focus = errorLine === null ? -1 : focusLine(ex, errorLine) - ex.start;
  let steps = fixed.length === 0 || (fixed.length === 1 && fixed[0] === "") ? [] : align(ex.lines, fixed, focus);
  if (steps.length && !steps.some((s) => s.kind === "same" || s.kind === "edit")) {
    // Lines that match nothing in the source can't be placed, except environments being closed: they go before the line asked about.
    if (focus < 0 || !fixed.every((l) => /^\s*\\end\{[^}]+\}\s*$/.test(l))) return [];
    steps = [...fixed.map((_, f): Step => ({ kind: "add", f })), { kind: "same", o: focus, f: -1 }];
  }
  const changed = steps.map((st, k) => (st.kind === "same" ? -1 : k)).filter((k) => k >= 0);
  if (!changed.length) {
    return pkg ? [{ file, start: ex.start, end: ex.start - 1, original: [], replacement: [], usePackage: pkg, explanation, source: "model" }] : [];
  }
  // Runs of changed steps, each a separate place in the source.
  const hunks: Array<[number, number]> = [];
  for (const k of changed) {
    const last = hunks.at(-1);
    if (last && k === last[1] + 1) last[1] = k;
    else hunks.push([k, k]);
  }
  const make = (first: number, last: number, withPackage: boolean): Proposal | null => {
    const span = steps.slice(first, last + 1);
    const original: string[] = [];
    const replacement: string[] = [];
    for (const s of span) {
      if (s.kind !== "add") original.push(ex.lines[s.o]);
      if (s.kind === "edit") replacement.push(keepIndent(ex.lines[s.o], fixed[s.f]));
      else if (s.kind !== "drop") replacement.push(fixed[s.f]);
    }
    if (original.length > MAX_CHANGED_LINES || replacement.length > MAX_CHANGED_LINES + 2) return null;
    // Where the span starts in the excerpt: its first original line, or, for pure additions, before the next one.
    const firstOriginal = span.find((s) => s.kind !== "add") as { o: number } | undefined;
    const nextOriginal = steps.slice(last + 1).find((s) => s.kind !== "add") as { o: number } | undefined;
    const prevOriginal = [...steps.slice(0, first)].reverse().find((s) => s.kind !== "add") as { o: number } | undefined;
    const at = firstOriginal?.o ?? nextOriginal?.o ?? (prevOriginal ? prevOriginal.o + 1 : 0);
    return renameEnd({ file, start: ex.start + at, end: ex.start + at + original.length - 1, original, replacement, usePackage: withPackage ? pkg : null, explanation, source: "model" }, ex);
  };
  const all = make(hunks[0][0], hunks[hunks.length - 1][1], true);
  const out: Proposal[] = [];
  if (hunks.length > 1 && errorLine !== null) {
    // The hunk nearest the error line, on its own.
    const distance = (p: Proposal) => (errorLine < p.start ? p.start - errorLine : errorLine > Math.max(p.end, p.start) ? errorLine - Math.max(p.end, p.start) : 0);
    const singles = hunks.map(([a, b]) => make(a, b, true)).filter((p): p is Proposal => !!p);
    singles.sort((x, y) => distance(x) - distance(y));
    if (singles[0]) out.push(singles[0]);
  }
  if (all) out.push(all);
  return out;
}

/**
 * An environment renamed in its \begin is renamed in its \end too: models
 * often fix only the line they were shown. Extends the proposal down to that
 * \end when it's in the excerpt and the proposal left it alone.
 */
function renameEnd(p: Proposal, ex: Excerpt): Proposal {
  const was = p.original.map((l) => /\\begin\{([^}]+)\}/.exec(l)?.[1]).find(Boolean);
  const now = p.replacement.map((l) => /\\begin\{([^}]+)\}/.exec(l)?.[1]).find(Boolean);
  if (!was || !now || was === now || p.replacement.some((l) => l.includes(`\\end{${was}}`) || l.includes(`\\end{${now}}`))) return p;
  const from = p.end + 1 - ex.start;
  const at = ex.lines.findIndex((l, i) => i >= from && l.includes(`\\end{${was}}`));
  if (at < 0 || at - from > MAX_CHANGED_LINES) return p;
  const between = ex.lines.slice(from, at + 1);
  return {
    ...p,
    end: ex.start + at,
    original: [...p.original, ...between],
    replacement: [...p.replacement, ...between.slice(0, -1), between[between.length - 1].replace(`\\end{${was}}`, `\\end{${now}}`)],
  };
}

/** The fullest proposal for a reply, or null. */
export function proposalFromReply(reply: Reply, file: string, ex: Excerpt): Proposal | null {
  return proposalsFromReply(reply, file, ex).at(-1) ?? null;
}

// ---- Applying and judging ---------------------------------------------

/**
 * The files' new text with the proposal applied. `texts` holds the current
 * text of the proposal's file and of the main document. Null if the lines it
 * replaces have changed since, or the package can't be added.
 */
export function applyProposal(p: Proposal, mainFile: string, texts: Record<string, string>): Record<string, string> | null {
  const out: Record<string, string> = {};
  if (p.replacement.length || p.original.length) {
    const lines = (texts[p.file] ?? "").split("\n");
    const now = lines.slice(p.start - 1, p.end);
    if (now.length !== p.original.length || now.some((l, i) => l !== p.original[i])) return null;
    lines.splice(p.start - 1, p.original.length, ...p.replacement);
    if (p.append?.length) {
      while (lines.length && !lines.at(-1)!.trim()) lines.pop();
      lines.push(...p.append, "");
    }
    out[p.file] = lines.join("\n");
  }
  if (p.usePackage) {
    const main = out[mainFile] ?? texts[mainFile];
    if (main === undefined) return null;
    if (!loadedPackages(main).includes(p.usePackage)) {
      const added = addPackage(main, p.usePackage);
      if (added === null) return null;
      out[mainFile] = added;
    }
  }
  return Object.keys(out).length ? out : null;
}

export type Verdict =
  /** The error is gone and nothing new broke. */
  | { kind: "fixed" }
  /** The error is gone, but TeX now reports other new errors. */
  | { kind: "partial"; errors: Diagnostic[] }
  /** The error is still there. */
  | { kind: "failed"; errors: Diagnostic[] };

/** A message without TeX's "(near …)" context, which changes when the line does. */
const bare = (m: string) => m.replace(/\s*\(near ".*"\)\s*$/, "");
const keyOf = (d: Diagnostic) => `${d.file ?? ""}\n${bare(d.message)}`;

/** How far an error may move and still count as the same one. */
const SAME_PLACE = 3;

/**
 * Compare the errors of the build that failed with those of a check build
 * that has the fix applied. `shift` is how many lines the fix added above the
 * target (a package line in the same file moves everything down by one).
 */
export function judge(target: Diagnostic, before: Diagnostic[], after: Diagnostic[], shift = 0): Verdict {
  const errorsBefore = before.filter((d) => d.severity === "error");
  const errorsAfter = after.filter((d) => d.severity === "error");
  // The target is judged among problems of its own kind (a figure note is a warning).
  const ownKind = after.filter((d) => d.severity === target.severity);
  const ownBefore = before.filter((d) => d.severity === target.severity);
  const stillThere = ownKind.filter(
    (d) => keyOf(d) === keyOf(target) && (target.line === null || d.line === null || Math.abs(d.line - (target.line + shift)) <= SAME_PLACE),
  );
  if (stillThere.length) return { kind: "failed", errors: stillThere };
  // However far the lines moved, a fix leaves fewer errors of this kind than before.
  const sameKind = (list: Diagnostic[]) => list.filter((d) => keyOf(d) === keyOf(target));
  if (sameKind(ownKind).length >= sameKind(ownBefore).length) return { kind: "failed", errors: sameKind(ownKind) };
  // New errors: more of a kind than there were before.
  const counts = new Map<string, number>();
  for (const d of errorsBefore) counts.set(keyOf(d), (counts.get(keyOf(d)) ?? 0) + 1);
  const fresh: Diagnostic[] = [];
  for (const d of errorsAfter) {
    const left = counts.get(keyOf(d)) ?? 0;
    if (left > 0) counts.set(keyOf(d), left - 1);
    else fresh.push(d);
  }
  return fresh.length ? { kind: "partial", errors: fresh } : { kind: "fixed" };
}

/** Lines above the target line that the proposal adds to the target's file. */
export function lineShift(p: Proposal, target: Diagnostic, mainFile: string, before: Record<string, string>, after: Record<string, string>): number {
  if (!target.file || target.line === null) return 0;
  let shift = 0;
  if (p.file === target.file && (p.original.length || p.replacement.length) && p.end < target.line) shift += p.replacement.length - p.original.length;
  if (p.usePackage && target.file === mainFile && after[mainFile] && before[mainFile] !== undefined) {
    // The package line goes into the preamble, above anything in the body.
    const delta = after[mainFile].split("\n").length - before[mainFile].split("\n").length - (p.file === mainFile ? p.replacement.length - p.original.length : 0);
    shift += delta;
  }
  return shift;
}

/** True when the error points somewhere AI Fix can look. */
export const fixable = (d: Diagnostic) => d.severity === "error" && !!d.file && !!d.line;

function stripComments(source: string): string {
  return source.replace(/(^|[^\\])%.*$/gm, "$1");
}
