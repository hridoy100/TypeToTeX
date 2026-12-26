// Co-authors' cursors and selections in the editor, each with a name and a colour.
import { StateEffect, StateField, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";

export interface Shown { login: string; anchor: number; head: number }

export const setCursors = StateEffect.define<Shown[]>();

/** A colour of their own for everyone, the same on every computer. */
export const hueOf = (login: string) => [...login.toLowerCase()].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

class Caret extends WidgetType {
  constructor(readonly login: string, readonly first: boolean) { super(); }
  eq(o: Caret) { return o.login === this.login && o.first === this.first; }
  toDOM() {
    const caret = document.createElement("span");
    caret.className = this.first ? "cm-peer-caret cm-peer-below" : "cm-peer-caret";
    caret.style.setProperty("--peer", `hsl(${hueOf(this.login)} 60% 45%)`);
    caret.setAttribute("aria-hidden", "true");
    const name = caret.appendChild(document.createElement("span"));
    name.className = "cm-peer-name";
    name.textContent = this.login;
    return caret;
  }
  ignoreEvent() { return true; }
}

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setCursors)) continue;
      const doc = tr.newDoc;
      const ranges: Range<Decoration>[] = [];
      for (const { login, anchor, head } of e.value) {
        const [a, h] = [Math.min(anchor, doc.length), Math.min(head, doc.length)];
        if (a !== h) ranges.push(Decoration.mark({ class: "cm-peer-selection", attributes: { style: `--peer: hsl(${hueOf(login)} 60% 50%)` } }).range(Math.min(a, h), Math.max(a, h)));
        // On the first line there is no room for the name above it.
        ranges.push(Decoration.widget({ widget: new Caret(login, doc.lineAt(h).number === 1), side: 1 }).range(h));
      }
      deco = Decoration.set(ranges, true);
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function peerCursors(): Extension {
  return [
    field,
    EditorView.baseTheme({
      ".cm-peer-caret": { position: "relative", borderLeft: "2px solid var(--peer)", marginLeft: "-1px", marginRight: "-1px" },
      ".cm-peer-name": {
        position: "absolute", left: "-2px", bottom: "100%", padding: "0 5px", borderRadius: "4px 4px 4px 0", background: "var(--peer)", color: "white",
        font: "600 10.5px/15px var(--font-ui, sans-serif)", whiteSpace: "nowrap", pointerEvents: "none", zIndex: "4", opacity: "0.92",
      },
      ".cm-peer-below .cm-peer-name": { bottom: "auto", top: "100%", borderRadius: "0 4px 4px 4px" },
      ".cm-peer-selection": { background: "color-mix(in srgb, var(--peer) 25%, transparent)" },
    }),
  ];
}
