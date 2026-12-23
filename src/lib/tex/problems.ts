// From TeX's log to the list of problems people see: placed where the mistake is, which is
// not always where TeX noticed it, with a note for each figure that has no description.
import type { Diagnostic } from "../api";
import { localize, locate, parseLog } from "./diagnostics";
import { figureNotes, foldClassWarnings } from "./figures";
import { explainStructure } from "./structure";

/** What a trial run that never ends is reported as. */
export const ENDLESS = "TeX never finished. Something here makes it go round in circles.";

export interface Sources {
  /** Every file of the project. */
  files: string[];
  /** The text of the .tex files. */
  texts: Record<string, string>;
}

/** `dir` is the folder TeX ran in. */
export function problemsIn(log: string, dir: string, { files, texts }: Sources, mainFile: string): Diagnostic[] {
  const known = new Set(files);
  const prefix = dir.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
  const found = parseLog(log).map((d) => {
    // Inside a package: say which, since there's no line in the project to go to.
    const outside = d.file && /^(?:\/|[A-Za-z]:)/.test(d.file) && !d.file.startsWith(prefix);
    return outside ? { ...d, file: null, line: null, message: `${d.message} (in ${d.file!.split("/").pop()})` } : d;
  });
  const notes = figureNotes(texts, mainFile);
  return [...foldClassWarnings(explainStructure(locate(localize(found, prefix, known), texts), texts), notes, texts), ...notes];
}

/** A document that typesets `part` alone with the preamble of `mainSource`. */
export function partDocument(mainSource: string, part: string): string | null {
  const at = mainSource.indexOf("\\begin{document}");
  if (at < 0) return null;
  return `${mainSource.slice(0, at)}\\begin{document}\n\\input{${part.replace(/\.tex$/, "")}}\n\\end{document}\n`;
}
