// Putting a file back together from the choices made for each conflicting part.
import type { Chunk } from "./api";

export type Pick = "mine" | "theirs" | "both";

/** The merged text, or null while a part is undecided. `picks` has one entry per conflict. */
export function assemble(chunks: Chunk[], picks: Array<Pick | null>): string | null {
  let out = "";
  let i = 0;
  for (const c of chunks) {
    if (c.kind === "same") {
      out += c.text;
      continue;
    }
    const pick = picks[i++];
    if (!pick) return null;
    if (pick === "both") {
      out += c.mine;
      // The last line of a file may not end in a line break; don't glue the two together.
      if (c.mine && c.theirs && !c.mine.endsWith("\n")) out += "\n";
      out += c.theirs;
    } else {
      out += c[pick];
    }
  }
  return out;
}

export const conflictCount = (chunks: Chunk[]) => chunks.filter((c) => c.kind === "conflict").length;

/** The text of a merge with nothing left to decide, else null. */
export const settledText = (chunks: Chunk[]) => (conflictCount(chunks) ? null : assemble(chunks, []));

/** A few lines around a conflict, to show where it is. */
export function context(text: string, end: "last" | "first", lines = 2): string {
  const all = text.replace(/\n$/, "").split("\n");
  return (end === "last" ? all.slice(-lines) : all.slice(0, lines)).join("\n");
}
