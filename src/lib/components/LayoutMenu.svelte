<script lang="ts">
  // "Layout" button in the top bar with a menu of the four arrangements, as in Overleaf.
  import Icon from "./Icon.svelte";
  import { LAYOUTS, layoutName, type Layout } from "../layout";
  import { app } from "../store.svelte";

  let { layout, onLayout }: { layout: Layout; onLayout: (l: Layout) => void } = $props();
  const swapped = $derived(app.settings.swapPanes);

  let open = $state(false);
  let root: HTMLDivElement;
  let items: HTMLButtonElement[] = $state([]);
  const current = $derived(LAYOUTS.find((l) => l.id === layout) ?? LAYOUTS[1]);
  const currentName = $derived(layoutName(current.id, swapped));
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

  function toggle() {
    open = !open;
    if (open) queueMicrotask(() => items[LAYOUTS.findIndex((l) => l.id === layout)]?.focus());
  }

  function pick(l: Layout) {
    onLayout(l);
    open = false;
  }

  function onKey(e: KeyboardEvent) {
    if (!open) return;
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") { open = false; e.stopPropagation(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  }

  function onOutside(e: PointerEvent) {
    if (open && !root.contains(e.target as Node)) open = false;
  }
</script>

<svelte:window onpointerdown={onOutside} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="layout" bind:this={root} onkeydown={onKey}>
  <button class="btn" class:active={open} aria-haspopup="menu" aria-expanded={open} aria-label="Layout: {currentName}" title="Layout: {currentName}" onclick={toggle}>
    <Icon name={current.icon} /><span class="chev"><Icon name="chevron" size={10} /></span>
  </button>
  {#if open}
    <div class="menu" role="menu" aria-label="Layout">
      <p class="head">Layout</p>
      {#each LAYOUTS as l, i (l.id)}
        <button bind:this={items[i]} role="menuitemradio" aria-checked={layout === l.id} class:on={layout === l.id} onclick={() => pick(l.id)}>
          <Icon name={l.icon} />
          <span class="name">{layoutName(l.id, swapped)}</span>
          <kbd>{mac ? "⌘⌥" : "Ctrl Alt "}{l.key}</kbd>
          <span class="check">{layout === l.id ? "✓" : ""}</span>
        </button>
      {/each}
      <hr />
      <button bind:this={items[LAYOUTS.length]} role="menuitemcheckbox" aria-checked={swapped} onclick={() => app.updateSettings({ swapPanes: !swapped })}>
        <Icon name="swap" />
        <span class="name">Swap editor and PDF<small>{swapped ? "PDF on the left, or on top" : "Editor on the left, or on top"}</small></span>
        <kbd>{mac ? "⌘⌥" : "Ctrl Alt "}0</kbd>
        <span class="check">{swapped ? "✓" : ""}</span>
      </button>
      <p class="tip">Drag the divider to resize. Double-click it to split evenly.</p>
    </div>
  {/if}
</div>

<style>
  .layout { position: relative; }
  .btn.active { background: var(--paper-sunk); }
  .chev { display: inline-flex; transform: rotate(90deg); color: var(--ink-faint); margin-left: -4px; }
  .menu {
    position: absolute; right: 0; top: calc(100% + 6px); z-index: 60; width: 270px; padding: 6px;
    background: var(--paper-raised); border: 1px solid var(--rule); border-radius: 10px;
    box-shadow: 0 16px 40px rgb(0 0 0 / 0.18);
  }
  .head { margin: 4px 8px 6px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-faint); }
  .menu button {
    width: 100%; display: flex; align-items: center; gap: 10px; padding: 7px 8px; border-radius: 6px;
    text-align: left; color: var(--ink-soft);
  }
  .menu button:hover, .menu button:focus-visible { background: var(--paper-sunk); color: var(--ink); outline: none; }
  .menu button.on { color: var(--accent); }
  .name { flex: 1; display: flex; flex-direction: column; }
  .name small { font-size: 11px; color: var(--ink-faint); }
  hr { border: 0; border-top: 1px solid var(--rule); margin: 6px 4px; }
  .check { width: 12px; color: var(--accent); font-weight: 600; }
  .tip { margin: 6px 8px 4px; padding-top: 8px; border-top: 1px solid var(--rule); font-size: 11.5px; color: var(--ink-faint); line-height: 1.4; }
</style>
