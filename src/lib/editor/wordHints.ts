// The list of words while writing prose. Tab takes the first; Enter still starts a new line
// unless a word was picked with the arrow keys, so the list never gets in the way of writing.
import { acceptCompletion, closeCompletion, completionStatus, selectedCompletion, selectedCompletionIndex, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { Prec, type EditorState, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import type { WordIndex } from "../words/words";
import { findTrigger } from "./completion";
import { ghostField } from "./ghost";

/** Commands whose argument is text to read. */
const TEXT = /^(?:text[a-z]*|emph|underline|(?:sub)*section|(?:sub)?paragraph|chapter|part|title|subtitle|caption|captionof|footnote|footnotetext|thanks|abstract|keywords|Description|mbox|item|parbox|frametitle|framesubtitle|todo|marginpar)$/;
const NOT_TEXT = /^(?:equation|align|alignat|flalign|gather|multline|eqnarray|displaymath|math|split|cases|[bpvBV]?matrix|tikzpicture|axis|lstlisting|verbatim|minted|filecontents|algorithmic)\*?$/;

/** Whether text to read is being written at `pos`: not math, code, a comment or a name. */
export function isProse(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  if (/(^|[^\\])%/.test(before) || findTrigger(before)) return false;
  const style = syntaxTree(state).resolveInner(pos, -1).name;
  if (/comment|variable|number|operator|link|typeName/i.test(style)) return false;
  // Math that's still open on this line.
  if ((before.replace(/\\\$/g, "").split("$").length - 1) % 2) return false;
  // The command whose braces or brackets the cursor is in.
  let depth = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    const c = before[i];
    if (c === "}" || c === "]") depth++;
    else if ((c === "{" || c === "[") && depth-- === 0) {
      const command = /\\([A-Za-z@]+)\*?(?:\[[^\]]*\])?(?:\{[^{}]*\})*$/.exec(before.slice(0, i))?.[1];
      if (command && (c === "[" || !TEXT.test(command))) return false;
      depth = 0;
    }
  }
  const open: string[] = [];
  for (const m of state.sliceDoc(Math.max(0, pos - 6000), pos).matchAll(/\\(begin|end)\{([^{}]*)\}/g)) {
    if (m[1] === "begin") open.push(m[2]);
    else if (open.at(-1) === m[2]) open.pop();
  }
  return !open.some((e) => NOT_TEXT.test(e));
}

const TYPED = /[A-Za-zÀ-ɏ]+(?:[-'’][A-Za-zÀ-ɏ]*)*$/;
const similar = { name: "Similar words", rank: 1 };

export function wordCompletions(index: WordIndex, enabled: () => boolean) {
  const source = (ctx: CompletionContext): CompletionResult | null => {
    if (!enabled() || (!ctx.explicit && ctx.state.field(ghostField, false))) return null;
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);
    const typed = TYPED.exec(before)?.[0] ?? "";
    if (!ctx.explicit && (typed.length < 2 || /^[A-Za-zÀ-ɏ]/.test(line.text.slice(before.length)))) return null;
    // Part of a number, a key or a file name.
    if (/[\w\\:/.@]$/.test(before.slice(0, before.length - typed.length)) || !isProse(ctx.state, ctx.pos)) return null;
    const context = ctx.state.sliceDoc(Math.max(0, ctx.pos - 200), ctx.pos - typed.length);
    const hints = typed ? index.complete(typed, context) : index.next(context);
    if (!hints.length) return null;
    return {
      from: ctx.pos - typed.length,
      options: hints.map((h, i): Completion => ({
        label: h.word,
        type: ctx.explicit ? "word asked" : "word",
        ...(h.similar ? { section: similar } : i === 0 ? { detail: "Tab" } : {}),
      })),
      // The order is ours, and similar words don't start with what was typed.
      filter: false,
      getMatch: (c) => (c.label.toLowerCase().startsWith(typed.toLowerCase()) && typed ? [0, typed.length] : []),
      update: (_current, _from, _to, next) => source(next),
    };
  };
  return source;
}

/** Put this before autocompletion(). */
export const wordKeys: Extension = Prec.highest(
  keymap.of([
    {
      key: "Enter",
      run: (view) => {
        if (selectedCompletion(view.state)?.type === "word" && selectedCompletionIndex(view.state) === 0) closeCompletion(view);
        return false;
      },
    },
    { key: "Tab", run: (view) => completionStatus(view.state) === "active" && (acceptCompletion(view), true) },
  ]),
);
