/** Commands that read or write files, run programs or change TeX itself: a drawing has no use for them. */
const UNSAFE = /\\(?:input|include|openin|openout|read|write|immediate|directlua|latelua|luaexec|catcode|csname|special|ShellEscape|usepackage|RequirePackage|documentclass|verbatiminput|lstinputlisting|includegraphics|includepdf|pgfplotstableread|pgfimage|pdfximage|pdffiledump|scantokens|loop|repeat)(?![A-Za-z])|\^\^|\btable\s*(?:\[[^\]]*\])?\s*\{[^{}\n;]*\.\w+\s*\}|\b(?:shell|raw gnuplot|gnuplot)\b/;

/** The first such command in a piece of LaTeX that a model wrote, or null. */
export const escapesTex = (latex: string): string | null => UNSAFE.exec(latex)?.[0] ?? null;
