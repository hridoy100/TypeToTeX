<script lang="ts">
  import Icon from "./Icon.svelte";
  import TreeNode from "./TreeNode.svelte";
  import type { Entry } from "../api";
  import { app } from "../store.svelte";

  let {
    entry,
    depth,
    expanded,
    renaming,
    dropTarget,
    onToggle,
    onMenu,
    onRenameDone,
  }: {
    entry: Entry;
    depth: number;
    expanded: Set<string>;
    renaming: string | null;
    dropTarget: string | null;
    onToggle: (path: string) => void;
    onMenu: (e: MouseEvent, entry: Entry) => void;
    onRenameDone: (entry: Entry, name: string | null) => void;
  } = $props();

  const open = $derived(expanded.has(entry.path));
  const icon = $derived(entry.isDir ? (open ? "folder-open" : "folder") : entry.name.endsWith(".tex") ? "tex" : "file");

  function activate() {
    if (entry.isDir) onToggle(entry.path);
    else app.openFile(entry.path);
  }

  function renameKey(e: KeyboardEvent) {
    const input = e.currentTarget as HTMLInputElement;
    if (e.key === "Enter") onRenameDone(entry, input.value);
    if (e.key === "Escape") onRenameDone(entry, null);
  }

  function focusSelectStem(node: HTMLInputElement) {
    node.focus();
    const dot = node.value.lastIndexOf(".");
    node.setSelectionRange(0, dot > 0 ? dot : node.value.length);
  }
</script>

<li>
  {#if renaming === entry.path}
    <div class="row" style:padding-left="{8 + depth * 14}px">
      <Icon name={icon} />
      <input class="field" value={entry.name} use:focusSelectStem onkeydown={renameKey} onblur={(e) => onRenameDone(entry, e.currentTarget.value)} />
    </div>
  {:else}
    <button
      class="row"
      class:active={app.active === entry.path}
      class:drop={entry.isDir && dropTarget === entry.path}
      data-path={entry.path}
      data-dir={entry.isDir ? "1" : undefined}
      style:padding-left="{8 + depth * 14}px"
      onclick={activate}
      oncontextmenu={(e) => onMenu(e, entry)}
      title={entry.path}
    >
      {#if entry.isDir}
        <span class="chev" class:open><Icon name="chevron" size={12} /></span>
      {:else}
        <span class="chev"></span>
      {/if}
      <Icon name={icon} />
      <span class="name">{entry.name}</span>
      {#if app.mainFile === entry.path}<span class="main" title="Main document">main</span>{/if}
      {#if app.isDirty(entry.path)}<span class="dot" title="Unsaved changes"></span>{/if}
    </button>
  {/if}
  {#if entry.isDir && open && entry.children}
    <ul>
      {#each entry.children as child (child.path)}
        <TreeNode entry={child} depth={depth + 1} {expanded} {renaming} {dropTarget} {onToggle} {onMenu} {onRenameDone} />
      {/each}
    </ul>
  {/if}
</li>

<style>
  ul { list-style: none; margin: 0; padding: 0; }
  li { list-style: none; }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    height: 26px;
    padding-right: 8px;
    color: var(--ink-soft);
    text-align: left;
    border-radius: 6px;
  }
  button.row:hover { background: var(--paper-sunk); color: var(--ink); }
  .row.active { background: var(--accent-soft); color: var(--ink); }
  .row.drop { background: var(--accent-soft); outline: 1.5px dashed var(--accent); outline-offset: -1.5px; color: var(--ink); }
  .chev { width: 12px; display: inline-flex; transition: transform 0.12s; }
  .chev.open { transform: rotate(90deg); }
  .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .main { font-size: 10px; color: var(--accent); border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; line-height: 14px; }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); }
  .field { height: 22px; padding: 0 6px; }
</style>
