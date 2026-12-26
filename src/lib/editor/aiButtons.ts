// "Improve writing", "Draw it" and "Ask AI", above selected text.
import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import { EditorView, ViewPlugin, showTooltip, type Tooltip, type ViewUpdate } from "@codemirror/view";

export interface AiActions {
  /** Offered only while this says so. */
  enabled: () => boolean;
  /** Null when the text can't be changed, so there's nothing to improve. */
  write: () => (() => void) | null;
  /** The same for a figure drawn from the text. */
  draw: () => (() => void) | null;
  ask: () => void;
}

function buttons(actions: AiActions): HTMLElement {
  const box = document.createElement("span");
  box.className = "cm-ai-buttons";
  const write = actions.write();
  const draw = actions.draw();
  for (const [text, title, run] of [
    ...(write ? [["Improve writing", "Fix grammar, make it clearer or shorten it (Ctrl+Shift+G)", write] as const] : []),
    ...(draw ? [["Draw it", "Draw a figure of what this describes (Ctrl+Shift+D)", draw] as const] : []),
    ["Ask AI", "Ask about it in the chat (Ctrl+Shift+E)", actions.ask] as const,
  ]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.title = title;
    // Keep the click from moving the cursor.
    button.addEventListener("mousedown", (e) => e.preventDefault());
    button.addEventListener("click", run);
    box.append(button);
  }
  return box;
}

/** Selected words that read as text, not a command or a formula. */
export function reads(state: EditorState): boolean {
  const { from, to } = state.selection.main;
  if (state.selection.ranges.length !== 1 || to - from >= 20000) return false;
  return (state.sliceDoc(from, to).replace(/\\[A-Za-z]+|\$[^$]*\$/g, " ").match(/\p{L}{2,}/gu)?.length ?? 0) >= 3;
}

export function aiButtons(actions: AiActions) {
  // The buttons wait until the selection rests, so they aren't in the way while dragging.
  const show = StateEffect.define<Tooltip>();
  const tooltip = StateField.define<Tooltip | null>({
    create: () => null,
    update(value, tr) {
      if (tr.selection || tr.docChanged) value = null;
      for (const e of tr.effects) if (e.is(show)) value = e.value;
      return value;
    },
    provide: (f) => showTooltip.from(f),
  });
  return [
    tooltip,
    ViewPlugin.fromClass(
      class {
        timer: ReturnType<typeof setTimeout> | undefined;
        update(u: ViewUpdate) {
          if (!u.docChanged && !u.selectionSet) return;
          clearTimeout(this.timer);
          if (!actions.enabled() || !reads(u.state)) return;
          this.timer = setTimeout(() => {
            if (!actions.enabled() || !reads(u.view.state)) return;
            const pos = u.view.state.selection.main.from;
            u.view.dispatch({ effects: show.of({ pos, above: true, create: () => ({ dom: buttons(actions) }) }) });
          }, 300);
        }
        destroy() {
          clearTimeout(this.timer);
        }
      },
    ),
    EditorView.theme({
      ".cm-tooltip.cm-ai-buttons": {
        display: "flex", gap: "4px", padding: "4px", border: "1px solid var(--rule)", borderRadius: "8px", whiteSpace: "nowrap",
        background: "var(--paper-raised)", boxShadow: "0 4px 14px rgb(0 0 0 / 0.15)",
      },
      ".cm-ai-buttons button": {
        padding: "0 7px", border: "1px solid var(--rule)", borderRadius: "6px", background: "var(--paper-raised)",
        color: "var(--accent)", font: "11px/17px var(--font-ui)", cursor: "pointer",
      },
      ".cm-ai-buttons button:hover, .cm-ai-buttons button:focus-visible": { background: "var(--accent-soft)" },
    }),
  ];
}
