<script lang="ts">
  // What changed in a file between two versions, in one column.
  import { EditorState } from "@codemirror/state";
  import { EditorView, lineNumbers } from "@codemirror/view";
  import { unifiedMergeView } from "@codemirror/merge";
  import { latex } from "../editor/latex";
  import { paperHighlight, paperTheme } from "../editor/theme";

  let { before, after }: { before: string; after: string } = $props();

  function show(host: HTMLElement) {
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: after,
        extensions: [
          lineNumbers(), latex, paperTheme, paperHighlight, EditorView.lineWrapping,
          EditorState.readOnly.of(true), EditorView.editable.of(false),
          unifiedMergeView({ original: before, mergeControls: false, gutter: false, syntaxHighlightDeletions: false, collapseUnchanged: { margin: 3, minSize: 6 }, diffConfig: { scanLimit: 2000 } }),
          EditorView.theme({
            ".cm-content": { padding: "8px 0" },
            ".cm-scroller": { fontSize: "12.5px" },
            "&.cm-merge-b .cm-changedLine": { background: "color-mix(in srgb, #16a34a 10%, transparent)" },
            "&.cm-merge-b .cm-changedText": { background: "color-mix(in srgb, #16a34a 28%, transparent)" },
            ".cm-deletedChunk": { background: "color-mix(in srgb, var(--danger) 9%, transparent)", paddingLeft: "12px" },
            "&.cm-merge-b .cm-deletedText, .cm-deletedChunk .cm-deletedText": { background: "color-mix(in srgb, var(--danger) 26%, transparent)" },
            ".cm-collapsedLines": { background: "var(--paper-sunk)", color: "var(--ink-faint)", fontFamily: "var(--font-ui)", fontSize: "12px" },
          }),
        ],
      }),
    });
    return { destroy: () => view.destroy() };
  }
</script>

{#key before + "\0" + after}<div class="diff" use:show></div>{/key}

<style>
  .diff { height: 100%; overflow: auto; }
</style>
