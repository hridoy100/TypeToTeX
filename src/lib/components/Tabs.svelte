<script lang="ts">
  import Icon from "./Icon.svelte";
  import ModeSwitch from "./ModeSwitch.svelte";
  import { app } from "../store.svelte";
  import { basename } from "../paths";
  import { confirmAction } from "../api";

  async function close(e: MouseEvent, path: string) {
    e.stopPropagation();
    if (app.isDirty(path) && !(await confirmAction(`Close ${basename(path)} without saving?`))) return;
    app.closeFile(path);
  }
</script>

{#if app.openPaths.length}
  <div class="row">
  <div class="tabs" role="tablist">
    {#each app.openPaths as path (path)}
      <div class="tab" class:active={app.active === path} role="tab" tabindex="0" aria-selected={app.active === path}
        onclick={() => (app.active = path)} onkeydown={(e) => e.key === "Enter" && (app.active = path)}
        onauxclick={(e) => e.button === 1 && close(e, path)} title={path}>
        <span>{basename(path)}</span>
        <button class="x" class:dirty={app.isDirty(path)} aria-label="Close {basename(path)}" onclick={(e) => close(e, path)}>
          <span class="dot"></span><Icon name="close" size={12} />
        </button>
      </div>
    {/each}
  </div>
  {#if app.canEdit}<div class="mode"><ModeSwitch compact /></div>{/if}
  </div>
{/if}

<style>
  .row { display: flex; background: var(--paper); }
  .tabs { flex: 1; min-width: 0; display: flex; gap: 2px; padding: 6px 8px 0; border-bottom: 1px solid var(--rule); overflow-x: auto; }
  .mode { flex: none; display: flex; align-items: center; padding: 0 8px; border-bottom: 1px solid var(--rule); }
  .tab {
    display: flex; align-items: center; gap: 6px;
    height: 30px; padding: 0 6px 0 12px;
    border-radius: 7px 7px 0 0;
    color: var(--ink-soft); cursor: pointer; white-space: nowrap;
    border: 1px solid transparent; border-bottom: 0;
  }
  .tab:hover { color: var(--ink); }
  .tab.active { background: var(--paper-raised); color: var(--ink); border-color: var(--rule); margin-bottom: -1px; }
  .x { width: 18px; height: 18px; display: grid; place-items: center; border-radius: 4px; color: var(--ink-faint); }
  .x:hover { background: var(--paper-sunk); color: var(--ink); }
  .x .dot { display: none; width: 7px; height: 7px; border-radius: 50%; background: var(--accent); }
  .x.dirty .dot { display: block; }
  .x.dirty :global(svg) { display: none; }
  .x.dirty:hover .dot { display: none; }
  .x.dirty:hover :global(svg) { display: block; }
  .x > * { grid-area: 1 / 1; }
</style>
