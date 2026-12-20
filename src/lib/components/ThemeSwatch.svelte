<script lang="ts">
  // A tiny preview of an editor theme: a few lines of coloured "code".
  import type { EditorColors } from "../editor/themes";

  let { id, name, colors, selected, onpick }: { id: string; name: string; colors?: EditorColors; selected: boolean; onpick: () => void } = $props();

  // The TypeToTeX theme has no fixed colours; preview it with the app palette.
  const c = $derived(
    colors ?? {
      bg: "var(--paper-raised)", fg: "var(--ink)", comment: "var(--ink-faint)", keyword: "var(--accent)",
      command: "#0f766e", env: "#b45309", math: "#be185d", heading: "var(--ink)",
    },
  );
</script>

<button class="swatch" class:selected onclick={onpick} title={name} data-theme-id={id}>
  <span class="preview" style:background={c.bg}>
    <span><i style:background={c.keyword} style:width="30%"></i><i style:background={c.env} style:width="40%"></i></span>
    <span><i style:background={c.fg} style:width="62%"></i></span>
    <span><i style:background={c.command} style:width="22%"></i><i style:background={c.math} style:width="34%"></i></span>
    <span><i style:background={c.comment} style:width="48%"></i></span>
  </span>
  <span class="name">{name}</span>
</button>

<style>
  .swatch { display: flex; flex-direction: column; gap: 4px; padding: 4px; border-radius: 8px; border: 1.5px solid transparent; text-align: left; }
  .swatch:hover { border-color: var(--rule); }
  .swatch.selected { border-color: var(--accent); }
  .preview { display: flex; flex-direction: column; gap: 5px; padding: 8px; height: 54px; border-radius: 5px; box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.08); }
  .preview span { display: flex; gap: 4px; }
  .preview i { display: block; height: 4px; border-radius: 2px; }
  .name { font-size: 11.5px; color: var(--ink-soft); padding-left: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .selected .name { color: var(--ink); font-weight: 600; }
</style>
