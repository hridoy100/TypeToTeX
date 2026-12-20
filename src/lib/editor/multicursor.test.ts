import { describe, expect, it } from "vitest";
import { EditorState, EditorSelection } from "@codemirror/state";
import { addsCursor, multipleCursors, selectsRectangle } from "./multicursor";
import { toggleWrap } from "./formatting";

const click = (m: Partial<MouseEvent> = {}) => ({ altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, button: 0, ...m });

describe("multiple cursors", () => {
  it("Alt+click adds a cursor on every system", () => {
    expect(addsCursor(click({ altKey: true }), false)).toBe(true);
    expect(addsCursor(click({ altKey: true }), true)).toBe(true);
  });

  it("Ctrl+click adds one on Windows and Linux, Cmd+click on a Mac", () => {
    expect(addsCursor(click({ ctrlKey: true }), false)).toBe(true);
    expect(addsCursor(click({ metaKey: true }), true)).toBe(true);
    expect(addsCursor(click({ ctrlKey: true }), true)).toBe(false);
  });

  it("a plain or Shift click doesn't add one; Alt+Shift drags a rectangle", () => {
    expect(addsCursor(click())).toBe(false);
    expect(addsCursor(click({ shiftKey: true }))).toBe(false);
    expect(addsCursor(click({ altKey: true, shiftKey: true }))).toBe(false);
    expect(selectsRectangle(click({ altKey: true, shiftKey: true }))).toBe(true);
    expect(selectsRectangle(click({ altKey: true }))).toBe(false);
  });

  it("keeps several cursors and types at all of them", () => {
    let state = EditorState.create({
      doc: "one\ntwo\nthree",
      extensions: multipleCursors,
      selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(4), EditorSelection.cursor(8)]),
    });
    expect(state.selection.ranges).toHaveLength(3);
    state = state.update(state.replaceSelection("- ")).state;
    expect(state.doc.toString()).toBe("- one\n- two\n- three");
  });

  it("bold applies at every selection", () => {
    let state = EditorState.create({
      doc: "alpha beta",
      extensions: multipleCursors,
      selection: EditorSelection.create([EditorSelection.range(0, 5), EditorSelection.range(6, 10)]),
    });
    state = state.update(toggleWrap(state, "\\textbf{", "}")).state;
    expect(state.doc.toString()).toBe("\\textbf{alpha} \\textbf{beta}");
  });
});
