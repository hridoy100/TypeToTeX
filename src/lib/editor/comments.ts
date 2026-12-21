// Review comments in the editor: highlighted text, and a Comment button on a selection.
import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, showTooltip, type DecorationSet, type Tooltip } from "@codemirror/view";
import type { Thread } from "../api";
import { locate } from "../anchors";

interface Shown { threads: Thread[]; focused: number | null }

export const setComments = StateEffect.define<Shown>();

const mark = (number: number, focused: boolean) =>
  Decoration.mark({ class: focused ? "cm-comment cm-comment-on" : "cm-comment", number, inclusive: false });

/** Highlights for open threads. Ones already placed keep following their text as it is edited. */
export function placeComments(old: DecorationSet, doc: string, { threads, focused }: Shown): DecorationSet {
  const placed = new Map<number, { from: number; to: number }>();
  old.between(0, doc.length, (from, to, d) => void placed.set(d.spec.number, { from, to }));
  const ranges = threads.flatMap((t) => {
    const at = placed.get(t.number) ?? locate(doc, t.anchor);
    return at && at.to > at.from && at.to <= doc.length ? [mark(t.number, t.number === focused).range(at.from, at.to)] : [];
  });
  return Decoration.set(ranges, true);
}

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setComments)) deco = placeComments(deco, tr.newDoc.toString(), e.value);
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** `canComment` and `begin` come from the app; `pick` is a click on commented text. */
export function comments(app: { canComment: () => boolean; begin: (state: EditorState) => void; pick: (number: number) => void }): Extension {
  const button = (state: EditorState): Tooltip | null => {
    const { from, to, head, empty } = state.selection.main;
    if (empty || !app.canComment() || !state.sliceDoc(from, to).trim()) return null;
    return {
      pos: head,
      above: head === from,
      create(view) {
        const dom = document.createElement("div");
        dom.className = "cm-comment-add";
        const b = dom.appendChild(document.createElement("button"));
        b.textContent = "Comment";
        b.title = "Comment on this text (Ctrl+Alt+M)";
        // Keep the selection when the button takes the click.
        b.addEventListener("mousedown", (e) => e.preventDefault());
        b.addEventListener("click", () => app.begin(view.state));
        return { dom };
      },
    };
  };
  const tooltip = StateField.define<Tooltip | null>({
    create: button,
    update: (value, tr) => (tr.docChanged || tr.selection ? button(tr.state) : value),
    provide: (f) => showTooltip.from(f),
  });
  return [
    field,
    tooltip,
    EditorView.domEventHandlers({
      click(e, view) {
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos === null || !(e.target as HTMLElement).closest(".cm-comment")) return;
        // Of overlapping comments, the shortest is the one that was aimed at.
        let best: { number: number; size: number } | null = null;
        view.state.field(field).between(pos, pos, (from, to, d) => {
          if (!best || to - from < best.size) best = { number: d.spec.number, size: to - from };
        });
        if (best) app.pick((best as { number: number }).number);
      },
    }),
  ];
}
