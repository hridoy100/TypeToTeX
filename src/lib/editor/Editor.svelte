<script lang="ts">
  import { onMount } from "svelte";
  import { EditorState, EditorSelection, Compartment, StateEffect, StateField, Transaction, type Extension } from "@codemirror/state";
  import { EditorView, Decoration, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from "@codemirror/view";
  import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
  import { bracketMatching, indentOnInput } from "@codemirror/language";
  import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
  import { latexCompletions, openOnBrace } from "./completion";
  import { multipleCursors } from "./multicursor";
  import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
  import { latex } from "./latex";
  import { paperTheme, paperHighlight } from "./theme";
  import { wrapSelection } from "./formatting";
  import { diff } from "@codemirror/merge";
  import { comments, setComments } from "./comments";
  import { makeAnchor } from "../anchors";
  import { collab } from "../collab.svelte";
  import { app } from "../store.svelte";
  import { viewKind } from "../paths";
  import { themeVariables } from "./themes";

  // A brief highlight on the line a jump landed on (from the PDF or the problems list).
  const flashLine = StateEffect.define<number | null>();
  const flashMark = Decoration.line({ class: "cm-flash-line" });
  const flashField = StateField.define({
    create: () => Decoration.none,
    update(deco, tr) {
      deco = deco.map(tr.changes);
      for (const e of tr.effects) {
        if (e.is(flashLine)) deco = e.value === null ? Decoration.none : Decoration.set([flashMark.range(e.value)]);
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  let host: HTMLDivElement;
  let view: EditorView | undefined;
  // One EditorState per file keeps undo history and cursor when switching tabs.
  const states = new Map<string, EditorState>();
  const wrapping = new Compartment();
  const fontSize = new Compartment();
  const access = new Compartment();
  // readOnly covers typing and most commands; the filter stops everything else.
  const locked = [EditorState.readOnly.of(true), EditorState.changeFilter.of(() => false)];
  /** A file's text as the editor holds it, with plain line breaks. */
  const textOf = (path: string) => (app.buffers[path]?.text ?? "").replace(/\r\n?/g, "\n");
  let shown: string | null = null;
  const themeStyle = $derived(
    Object.entries(themeVariables(app.settings.editorTheme)).map(([k, val]) => `${k}:${val}`).join(";"),
  );

  function extensions(path: string): Extension[] {
    return [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      drawSelection(),
      multipleCursors,
      history(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      highlightSelectionMatches(),
      flashField,
      comments({
        canComment: () => collab.canComment,
        begin: (state) => beginComment(path, state),
        pick: (number) => collab.focus(number),
      }),
      access.of(app.canEdit ? [] : locked),
      autocompletion({
        override: [
          latexCompletions({
            labels: () => app.index.labels,
            citations: () => app.index.citations,
            macros: () => app.index.macros,
            environments: () => app.index.environments,
            files: () => app.filePaths(),
          }),
        ],
        icons: false,
      }),
      openOnBrace,
      latex,
      paperTheme,
      paperHighlight,
      wrapping.of(app.settings.wordWrap ? EditorView.lineWrapping : []),
      fontSize.of(EditorView.theme({ ".cm-scroller": { fontSize: `${app.settings.editorFontSize}px` } })),
      keymap.of([
        { key: "Mod-s", run: () => (app.saveAndMaybeCompile(path), true), preventDefault: true },
        { key: "Mod-Enter", run: () => (app.compile(), true), preventDefault: true },
        { key: "Mod-Shift-Enter", run: () => (app.compile("draft"), true), preventDefault: true },
        { key: "Mod-Alt-j", run: () => (app.syncToPdf(path), true), preventDefault: true },
        { key: "Mod-Alt-m", run: (v) => (collab.canComment ? beginComment(path, v.state) : app.notify("Connect this project to GitHub to add comments"), true), preventDefault: true },
        ...completionKeymap,
        { key: "Mod-b", run: wrapSelection("\\textbf{", "}") },
        { key: "Mod-i", run: wrapSelection("\\textit{", "}") },
        { key: "Mod-m", run: wrapSelection("$", "$") },
        ...closeBracketsKeymap,
        ...searchKeymap,
        ...historyKeymap,
        indentWithTab,
        ...defaultKeymap,
      ]),
      // Observe keys even when the keymap handles them, including Enter and Backspace.
      EditorView.domEventObservers({ keydown: (e) => { if (!e.repeat) app.typed(e); } }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) app.edit(path, u.state.doc.toString());
        if (u.selectionSet || u.docChanged) app.cursorLine = u.state.doc.lineAt(u.state.selection.main.head).number;
      }),
    ];
  }

  function beginComment(path: string, state: EditorState) {
    const { from, to } = state.selection.main;
    collab.begin(makeAnchor(path, state.doc.toString(), from, to));
  }

  function show(path: string | null) {
    if (!view) return;
    if (shown) states.set(shown, view.state);
    shown = path;
    if (!path) return;
    let state = states.get(path);
    const text = textOf(path);
    if (!state || state.doc.toString() !== text) {
      state = EditorState.create({ doc: text, extensions: extensions(path) });
    }
    view.setState(state);
    view.dispatch({ effects: access.reconfigure(app.canEdit ? [] : locked) });
    showComments();
    view.focus();
  }

  function showComments() {
    if (!view || !shown) return;
    const threads = collab.openThreads.filter((t) => t.anchor.path === shown);
    view.dispatch({ effects: setComments.of({ threads, focused: collab.focused }) });
  }

  onMount(() => {
    view = new EditorView({ parent: host });
    show(app.active && !viewKind(app.active) ? app.active : null);
    return () => view?.destroy();
  });

  $effect(() => {
    // Images and PDFs have no text buffer; they show in the viewer over the editor.
    const path = app.active && !viewKind(app.active) ? app.active : null;
    if (path !== shown) show(path);
  });

  // Forget cached states for files that were closed.
  $effect(() => {
    for (const p of [...states.keys()]) if (!app.openPaths.includes(p)) states.delete(p);
  });

  // Jump to a line when asked (from the problems list, and later from SyncTeX).
  $effect(() => {
    const r = app.reveal;
    if (!r || !view || r.path !== shown) return;
    const line = view.state.doc.line(Math.min(Math.max(1, r.line), view.state.doc.lines));
    view.dispatch({
      selection: EditorSelection.cursor(line.from),
      effects: [EditorView.scrollIntoView(line.from, { y: "center" }), flashLine.of(line.from)],
    });
    view.focus();
    const v = view;
    const seq = r.seq;
    setTimeout(() => { if (app.reveal?.seq === seq && v === view) v.dispatch({ effects: flashLine.of(null) }); }, 1600);
  });

  // The open file changed on disk: change only what differs, so the cursor, the
  // scroll position and comments stay put. Undo skips over a co-author's edits.
  $effect(() => {
    if (!app.diskReload || !view || !shown) return;
    const text = textOf(shown);
    const now = view.state.doc.toString();
    if (now === text) return;
    view.dispatch({
      changes: diff(now, text, { scanLimit: 500 }).map((c) => ({ from: c.fromA, to: c.toA, insert: text.slice(c.fromB, c.toB) })),
      annotations: Transaction.addToHistory.of(false),
      filter: false,
    });
    showComments();
  });

  $effect(() => {
    void [collab.threads, collab.focused, app.active];
    showComments();
  });

  $effect(() => {
    const extension = app.canEdit ? [] : locked;
    view?.dispatch({ effects: access.reconfigure(extension) });
  });

  $effect(() => {
    const wrap = app.settings.wordWrap;
    const size = app.settings.editorFontSize;
    view?.dispatch({
      effects: [
        wrapping.reconfigure(wrap ? EditorView.lineWrapping : []),
        fontSize.reconfigure(EditorView.theme({ ".cm-scroller": { fontSize: `${size}px` } })),
      ],
    });
  });
</script>

<div class="editor" bind:this={host} class:hidden={!app.active} style={themeStyle}></div>

<style>
  .editor { height: 100%; overflow: hidden; }
  .hidden { display: none; }
  .editor :global(.cm-line.cm-flash-line) {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    animation: line-fade 1.6s ease-out forwards;
  }
  .editor :global(.cm-comment) { background: color-mix(in srgb, #f5b301 26%, transparent); border-bottom: 2px solid #f5b301; cursor: pointer; }
  .editor :global(.cm-comment-on) { background: color-mix(in srgb, #f5b301 50%, transparent); }
  .editor :global(.cm-tooltip:has(.cm-comment-add)), .editor :global(.cm-tooltip.cm-comment-add) { border: 0; background: none; }
  .editor :global(.cm-comment-add button) {
    margin: 4px 0; padding: 4px 10px; border-radius: 6px; font: 12px var(--font-ui);
    background: var(--accent); color: white; box-shadow: 0 3px 10px rgb(0 0 0 / 0.2);
  }
  @keyframes line-fade {
    0%, 60% { background: color-mix(in srgb, var(--accent) 22%, transparent); }
    100% { background: transparent; }
  }
</style>
