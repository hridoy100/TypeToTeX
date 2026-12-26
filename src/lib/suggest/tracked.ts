// Suggested changes in the editor: added text in its author's colour, removed text
// struck through where it was, and Accept and Reject on a click.
import { StateEffect, StateField, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, showTooltip, WidgetType, type DecorationSet, type Tooltip } from "@codemirror/view";
import { hueOf } from "../together/cursors";
import type { Mark } from "./marks";

export const setMarks = StateEffect.define<Mark[]>();
/** Show Accept and Reject for a suggestion, at a place in the text. */
const pickMark = StateEffect.define<{ id: string; pos: number } | null>();

const colour = (login: string) => `--by: hsl(${hueOf(login)} 60% 42%)`;
const LONGEST = 400;

class Removed extends WidgetType {
  constructor(readonly mark: Mark) { super(); }
  eq(o: Removed) { return o.mark.id === this.mark.id && o.mark.text === this.mark.text; }
  toDOM() {
    const el = document.createElement("del");
    el.className = "cm-removed";
    el.dataset.change = this.mark.id;
    el.style.cssText = colour(this.mark.author);
    const { text } = this.mark;
    el.textContent = (text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text).replace(/\n/g, "⏎");
    return el;
  }
  ignoreEvent() { return false; }
}

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setMarks)) continue;
      const ranges: Range<Decoration>[] = e.value.filter((m) => m.to <= tr.newDoc.length).map((m) => m.kind === "delete"
        ? Decoration.widget({ widget: new Removed(m), side: -1 }).range(m.from)
        : Decoration.mark({ class: "cm-added", attributes: { "data-change": m.id, style: colour(m.author) } }).range(m.from, m.to));
      deco = Decoration.set(ranges, true);
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function trackedChanges(app: { picked: (id: string) => void; describe: (id: string) => { author: string; when: string } | null; canDecide: () => boolean; decide: (id: string, accept: boolean) => void }): Extension {
  const tooltip = StateField.define<Tooltip | null>({
    create: () => null,
    update(value, tr) {
      if (tr.docChanged) value = null;
      for (const e of tr.effects) {
        if (!e.is(pickMark)) continue;
        const what = e.value && app.describe(e.value.id);
        if (!e.value || !what) value = null;
        else {
          const { id, pos } = e.value;
          value = { pos, above: true, create: () => ({ dom: card(id, what) }) };
        }
      }
      return value;
    },
    provide: (f) => showTooltip.from(f),
  });
  const card = (id: string, what: { author: string; when: string }) => {
    const dom = document.createElement("div");
    dom.className = "cm-change-card";
    const who = dom.appendChild(document.createElement("span"));
    who.appendChild(document.createElement("strong")).textContent = what.author;
    who.append(` ${what.when}`);
    if (app.canDecide()) for (const [name, accept] of [["Accept", true], ["Reject", false]] as const) {
      const b = dom.appendChild(document.createElement("button"));
      b.textContent = name;
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => app.decide(id, accept));
    }
    return dom;
  };
  return [
    field,
    tooltip,
    EditorView.domEventHandlers({
      click(e, view) {
        const id = (e.target as HTMLElement).closest<HTMLElement>("[data-change]")?.dataset.change;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        const open = view.state.field(tooltip);
        if (id && pos !== null) {
          view.dispatch({ effects: pickMark.of({ id, pos }) });
          app.picked(id);
        } else if (open) view.dispatch({ effects: pickMark.of(null) });
      },
      keydown(e, view) {
        if (e.key === "Escape" && view.state.field(tooltip)) view.dispatch({ effects: pickMark.of(null) });
      },
    }),
    EditorView.baseTheme({
      ".cm-added": { color: "color-mix(in srgb, var(--by) 65%, var(--ink))", background: "color-mix(in srgb, var(--by) 13%, transparent)", borderBottom: "1.5px solid var(--by)" },
      ".cm-added *": { color: "inherit !important" },
      ".cm-removed": { color: "color-mix(in srgb, var(--by) 65%, var(--ink))", textDecoration: "line-through", opacity: "0.75", cursor: "pointer", background: "color-mix(in srgb, var(--by) 8%, transparent)" },
      ".cm-tooltip:has(.cm-change-card), .cm-tooltip.cm-change-card": { padding: "0", boxShadow: "0 3px 12px rgb(0 0 0 / 0.16)" },
      ".cm-change-card": { display: "flex", alignItems: "center", gap: "6px", padding: "5px 6px 5px 10px !important", font: "12px var(--font-ui)" },
      ".cm-change-card span": { marginRight: "6px", color: "var(--ink-soft)" },
      ".cm-change-card button": { padding: "3px 9px", borderRadius: "5px", border: "1px solid var(--rule)", background: "var(--paper)" },
      ".cm-change-card button:hover": { borderColor: "var(--accent)", color: "var(--accent)" },
    }),
  ];
}
