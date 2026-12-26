<script lang="ts">
  import { onMount } from "svelte";
  import { Annotation, Prec, EditorState, EditorSelection, Compartment, StateEffect, StateField, Transaction, type Extension } from "@codemirror/state";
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
  import { ago, collab } from "../collab.svelte";
  import { aiButtons } from "./aiButtons";
  import { peerCursors, setCursors } from "../together/cursors";
  import { trackedChanges, setMarks } from "../suggest/tracked";
  import { suggest } from "../suggest/suggest.svelte";
  import { sharing } from "../together/together.svelte";
  import { listOf, type Change } from "../together/text";
  import { ghostText } from "./ghost";
  import { pictureDrop } from "./pictureDrop";
  import { reader } from "../voice/reader.svelte";
  import { nearest } from "../voice/paper";
  import { isProse, wordCompletions, wordKeys } from "./wordHints";
  import { WordIndex } from "../words/words";
  import { aiOn } from "../ai/on";
  import { suggestions } from "../ai/suggestions.svelte";
  import { chat } from "../chat/chat.svelte";
  import { pictures } from "../pictures/pictures.svelte";
  import { writing } from "../writing/writing.svelte";
  import { draw } from "../draw/draw.svelte";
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

  // The sentence that's being read aloud. The cursor stays where the user left it.
  const markReading = StateEffect.define<{ from: number; to: number } | null>();
  const readingMark = Decoration.mark({ class: "cm-reading" });
  const readingField = StateField.define({
    create: () => Decoration.none,
    update(deco, tr) {
      deco = deco.map(tr.changes);
      for (const e of tr.effects) if (e.is(markReading)) deco = e.value ? Decoration.set([readingMark.range(e.value.from, e.value.to)]) : Decoration.none;
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  // Word suggestions know the words of every document, and of the titles in the bibliography.
  const wordIndex = new WordIndex();
  $effect(() => {
    const citations = app.index.citations;
    if (!app.settings.wordHints) return;
    const timer = setTimeout(async () => {
      const files = app.filePaths().filter((f) => f.endsWith(".tex"));
      wordIndex.keep(new Set([...files, "titles"]));
      wordIndex.setFile("titles", citations.map((c) => (c.title ?? "").replace(/[{}]/g, "").replace(/\b[A-Z][a-z]+\b/g, (w) => w.toLowerCase())).join(". "));
      for (const f of files) if (f !== shown) wordIndex.setFile(f, await app.textOf(f).catch(() => ""));
      if (shown?.endsWith(".tex")) learn(shown);
    }, 600);
    return () => clearTimeout(timer);
  });
  let learnTimer: ReturnType<typeof setTimeout> | undefined;
  function learn(path: string) {
    if (view && shown === path) wordIndex.setFile(path, view.state.doc.toString(), view.state.selection.main.head);
  }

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

  /** Marks a co-author's edit, which isn't ours to pass on. */
  const fromPeer = Annotation.define<boolean>();
  const peerEdit = (changes: Change[]) => ({ changes, annotations: [fromPeer.of(true), Transaction.addToHistory.of(false)], filter: false });
  app.onReceived = (path, changes) => {
    if (path === shown) view?.dispatch(peerEdit(changes));
    else if (states.has(path)) states.set(path, states.get(path)!.update(peerEdit(changes)).state);
  };

  function extensions(path: string): Extension[] {
    const tex = path.endsWith(".tex");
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
      readingField,
      peerCursors(),
      trackedChanges({
        picked: (id) => suggest.pick(id),
        describe: (id) => {
          const m = suggest.marksOf(path).find((m) => m.id === id);
          return m ? { author: m.author, when: ago(new Date(m.at).toISOString()) } : null;
        },
        canDecide: () => app.canEdit,
        decide: (id, accept) => void suggest.decide(path, suggest.withPartner(path, id), accept),
      }),
      comments({
        canComment: () => collab.canComment,
        begin: (state) => beginComment(path, state),
        pick: (number) => collab.focus(number),
      }),
      access.of(app.canEdit ? [] : locked),
      tex ? aiButtons({ enabled: aiOn, write: () => (app.canEdit ? () => void writing.open(path) : null), draw: () => (app.canEdit ? () => void draw.open(path) : null), ask: () => chat.open() }) : [],
      wordKeys,
      autocompletion({
        override: [
          latexCompletions({
            labels: () => app.index.labels,
            citations: () => app.index.citations,
            macros: () => app.index.macros,
            environments: () => app.index.environments,
            files: () => app.filePaths(),
          }),
          ...(tex ? [wordCompletions(wordIndex, () => app.settings.wordHints)] : []),
        ],
        icons: false,
      }),
      openOnBrace,
      tex ? pictureDrop((file) => { if (app.canEdit) { noteCursor(view!.state); void pictures.open(path, file); } }) : [],
      ghostText({
        enabled: () => aiOn() && app.canEdit && app.settings.ai.suggestions,
        suggest: (ctx, signal, onText) => suggestions.ask(ctx, signal, onText),
        hint: (state, pos) => (app.settings.wordHints && tex && isProse(state, pos) ? wordIndex.ahead(state.sliceDoc(Math.max(0, pos - 200), pos)) : null),
      }),
      latex,
      paperTheme,
      paperHighlight,
      wrapping.of(app.settings.wordWrap ? EditorView.lineWrapping : []),
      fontSize.of(EditorView.theme({ ".cm-scroller": { fontSize: `${app.settings.editorFontSize}px` } })),
      // Ahead of the Mac's own Ctrl+Shift+E, which selects to the end of the line.
      Prec.high(keymap.of(["Mod-Shift-e", "Ctrl-Shift-e"].map((key) => ({ key, run: () => aiOn() && (chat.open(), true) })))),
      Prec.high(keymap.of([{ key: "Mod-Shift-f", run: () => aiOn() && (void chat.openFigure(), true) }])),
      keymap.of([
        ...(tex ? [{ key: "Mod-Shift-g", run: () => aiOn() && app.canEdit && (void writing.open(path), true), preventDefault: true }] : []),
        ...(tex ? [{ key: "Mod-Shift-d", run: () => aiOn() && app.canEdit && (void draw.open(path), true), preventDefault: true }] : []),
        { key: "Mod-Shift-a", run: () => app.canEdit && (suggest.setReviewing(!suggest.reviewing), true), preventDefault: true },
        { key: "Mod-s", run: () => (app.saveAndMaybeCompile(path), true), preventDefault: true },
        { key: "Mod-Enter", run: () => (app.compile(), true), preventDefault: true },
        { key: "Mod-Shift-Enter", run: () => (app.compile("draft"), true), preventDefault: true },
        { key: "Mod-Alt-j", run: () => (app.syncToPdf(path), true), preventDefault: true },
        { key: "Mod-Alt-m", run: (v) => (collab.canComment ? beginComment(path, v.state) : app.notify("Connect this project to GitHub to add comments"), true), preventDefault: true },
        ...completionKeymap,
        { key: "Escape", run: () => reader.active && (reader.stop(), true) },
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
        if (u.docChanged && tex) {
          clearTimeout(learnTimer);
          learnTimer = setTimeout(() => learn(path), 1200);
        }
        if (u.selectionSet || u.docChanged) noteCursor(u.state);
        if (u.docChanged && !u.transactions.some((t) => t.annotation(fromPeer))) app.edit(path, u.state.doc.toString(), listOf(u.changes), u.transactions.some((t) => t.isUserEvent("undo") || t.isUserEvent("redo")) ? "undo" : "me");
      }),
    ];
  }

  function noteCursor(state: EditorState) {
    const { from, to, head } = state.selection.main;
    const line = state.doc.lineAt(head);
    app.cursorLine = line.number;
    app.cursorColumn = head - line.from;
    app.selection = { from, to };
    if (shown) sharing.pointAt(shown, state.selection.main.anchor, head);
  }

  function beginComment(path: string, state: EditorState) {
    const { from, to } = state.selection.main;
    collab.begin(makeAnchor(path, state.doc.toString(), from, to));
  }

  function show(path: string | null) {
    if (!view) return;
    if (shown) states.set(shown, view.state);
    shown = path;
    if (!path) return sharing.pointAt(null, 0, 0);
    let state = states.get(path);
    const text = textOf(path);
    if (!state || state.doc.toString() !== text) {
      state = EditorState.create({ doc: text, extensions: extensions(path) });
    }
    view.setState(state);
    view.dispatch({ effects: access.reconfigure(app.canEdit ? [] : locked) });
    showComments();
    showCursors();
    showMarks();
    showReading();
    noteCursor(view.state);
    view.focus();
  }

  function showMarks() {
    if (view && shown) view.dispatch({ effects: setMarks.of(suggest.marksOf(shown)) });
  }

  $effect(() => {
    void suggest.marks;
    showMarks();
  });

  function showCursors() {
    if (view && shown) view.dispatch({ effects: setCursors.of(sharing.cursors(shown)) });
  }

  $effect(() => {
    void [sharing.moved, sharing.people];
    showCursors();
  });

  function showComments() {
    if (!view || !shown) return;
    const threads = collab.openThreads.filter((t) => t.anchor.path === shown);
    view.dispatch({ effects: setComments.of({ threads, focused: collab.focused }) });
  }

  onMount(() => {
    view = new EditorView({ parent: host });
    show(app.active && !viewKind(app.active) ? app.active : null);
    return () => { app.onReceived = null; clearTimeout(learnTimer); view?.destroy(); };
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

  let readBefore = false;
  function showReading() {
    if (!view || !shown) return;
    const place = reader.place?.file === shown ? reader.place : null;
    const was = view.state.field(readingField, false)?.iter().value ? view.state.field(readingField).iter() : null;
    if (!place) {
      readBefore = false;
      if (was) view.dispatch({ effects: markReading.of(null) });
      return;
    }
    const at = nearest(view.state.doc.toString(), place.source, place.from);
    if (at === null || !place.source) return view.dispatch({ effects: markReading.of(null) });
    // Follow the reading, unless the user went to another part of the file.
    const { top, height } = view.scrollDOM.getBoundingClientRect();
    const seen = was && view.coordsAtPos(was.from);
    const follow = !readBefore || !was || (seen && seen.bottom > top && seen.top < top + height);
    readBefore = true;
    view.dispatch({ effects: [markReading.of({ from: at, to: at + place.source.length }), ...(follow ? [EditorView.scrollIntoView(at, { y: "nearest", yMargin: 90 })] : [])] });
  }

  $effect(() => {
    void [reader.place, app.active];
    showReading();
  });

  // The open file changed on disk: change only what differs, so the cursor, the
  // scroll position and comments stay put. Undo skips over a
  // co-author's edits, but takes back a change the user applied (from AI Fix, say).
  $effect(() => {
    if (!app.diskReload || !view || !shown) return;
    const text = textOf(shown);
    const now = view.state.doc.toString();
    if (now === text) return;
    view.dispatch({
      changes: diff(now, text, { scanLimit: 500 }).map((c) => ({ from: c.fromA, to: c.toA, insert: text.slice(c.fromB, c.toB) })),
      annotations: Transaction.addToHistory.of(app.diskReload.undo === true),
      filter: false,
    });
    // Their places are those in the new text, and may have been shown on the old one.
    showComments();
    showMarks();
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
  .editor :global(.cm-reading) { background: color-mix(in srgb, var(--accent) 20%, transparent); border-radius: 3px; }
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
