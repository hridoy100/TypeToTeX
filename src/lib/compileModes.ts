// What the Compile button can run. "full" is the default.
export type CompileMode = "full" | "fast" | "draft" | "part";

export const COMPILE_MODES: Array<{ id: CompileMode; name: string; detail: string; short: string }> = [
  { id: "full", name: "Full", detail: "Every pass, bibliography and cross-references", short: "" },
  { id: "fast", name: "Fast", detail: "One pass, with images. References update next full compile", short: "Fast" },
  { id: "draft", name: "Draft", detail: "One pass, images as boxes. Fastest for big documents", short: "Draft" },
  { id: "part", name: "Current file only", detail: "Just the chapter you're editing, with images", short: "This file" },
];

export function isCompileMode(v: unknown): v is CompileMode {
  return COMPILE_MODES.some((m) => m.id === v);
}

/**
 * The mode to really run. "part" needs an open .tex file other than the main
 * document; otherwise a fast compile of the whole document stands in.
 */
export function effectiveMode(mode: CompileMode, active: string | null, main: string | null): { mode: CompileMode; file: string | null } {
  if (mode !== "part") return { mode, file: null };
  if (active && active.endsWith(".tex") && active !== main) return { mode, file: active };
  return { mode: "fast", file: null };
}
