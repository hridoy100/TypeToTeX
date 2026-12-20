// Multiple cursors, as in Overleaf: Alt+click (Option+click on a Mac) adds a
// cursor, and Cmd/Ctrl+click does too. Alt+Shift+drag selects a rectangle.
// Typing, deleting, autocomplete and Ctrl+B/I/M then act at every cursor.
// Escape goes back to one cursor; Ctrl/Cmd+D adds the next match of the selection;
// Ctrl+Alt+Up/Down (Cmd+Alt on a Mac) adds a cursor on the line above or below.
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, rectangularSelection } from "@codemirror/view";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

type Mods = Pick<MouseEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "button">;

/** Clicks that add a cursor instead of moving the only one. */
export function addsCursor(e: Mods, mac = isMac): boolean {
  if (e.shiftKey) return false; // Alt+Shift is the rectangle, Shift alone extends
  return e.altKey || (mac ? e.metaKey : e.ctrlKey);
}

/** Drags that select a rectangle (a cursor on each line). */
export function selectsRectangle(e: Mods): boolean {
  return e.altKey && e.shiftKey && e.button === 0;
}

export const multipleCursors: Extension = [
  EditorState.allowMultipleSelections.of(true),
  EditorView.clickAddsSelectionRange.of((e) => addsCursor(e)),
  rectangularSelection({ eventFilter: selectsRectangle }),
];
