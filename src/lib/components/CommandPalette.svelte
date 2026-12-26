<script lang="ts" module>
  export interface Action {
    id: string;
    title: string;
    hint?: string;
    run: () => void;
  }
</script>

<script lang="ts">
  // Ctrl+K: one box to run any action or jump to any file.
  import { fuzzyFilter } from "../fuzzy";
  import { app } from "../store.svelte";
  import type { Entry } from "../api";

  let { open = $bindable(false), actions }: { open?: boolean; actions: () => Action[] } = $props();

  let query = $state("");
  let selected = $state(0);
  let input: HTMLInputElement | undefined = $state();
  /** What had the focus before, to give it back. */
  let before: Element | null = null;

  function files(entries: Entry[], out: string[] = []): string[] {
    for (const e of entries) e.children ? files(e.children, out) : out.push(e.path);
    return out;
  }

  const items = $derived.by((): Action[] => {
    const all: Action[] = [
      ...actions(),
      ...files(app.tree).map((p) => ({ id: "file:" + p, title: p, hint: "Open file", run: () => app.openFile(p) })),
    ];
    return fuzzyFilter(query, all, (a) => a.title, 40);
  });

  $effect(() => {
    if (open) {
      query = "";
      selected = 0;
      before = document.activeElement;
      queueMicrotask(() => input?.focus());
    }
  });

  $effect(() => {
    void query;
    selected = 0;
  });

  function choose(a: Action | undefined) {
    if (!a) return;
    close();
    a.run();
  }

  function close() {
    open = false;
    if (before instanceof HTMLElement && before.isConnected) before.focus();
  }

  // Keep the chosen one in view as the arrow keys move past the edge.
  $effect(() => {
    if (open) document.getElementById(`palette-${selected}`)?.scrollIntoView({ block: "nearest" });
  });

  function onKey(e: KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); selected = Math.min(items.length - 1, selected + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); selected = Math.max(0, selected - 1); }
    else if (e.key === "Enter") { e.preventDefault(); choose(items[selected]); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="scrim" role="presentation" onclick={() => (open = false)}>
    <div class="palette" role="dialog" tabindex="-1" aria-label="Command palette" onclick={(e) => e.stopPropagation()}>
      <input bind:this={input} bind:value={query} onkeydown={onKey} placeholder="Type a command or file name…"
        role="combobox" aria-label="Command or file name" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list" aria-activedescendant={items.length ? `palette-${selected}` : undefined} spellcheck="false" />
      <ul role="listbox" id="palette-list" aria-label="Commands and files">
        {#each items as item, i (item.id)}
          <li role="option" id="palette-{i}" aria-selected={i === selected}>
            <button tabindex="-1" class:sel={i === selected} onmouseenter={() => (selected = i)} onclick={() => choose(item)}>
              <span>{item.title}</span>
              {#if item.hint}<kbd>{item.hint}</kbd>{/if}
            </button>
          </li>
        {:else}
          <li class="none" role="option" aria-selected="false" aria-disabled="true">Nothing matches.</li>
        {/each}
      </ul>
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 70; background: rgb(20 18 30 / 0.25); display: flex; justify-content: center; align-items: flex-start; padding-top: 12vh; }
  .palette {
    width: min(600px, 92vw); background: var(--paper-raised); border: 1px solid var(--rule);
    border-radius: 12px; box-shadow: 0 30px 80px rgb(0 0 0 / 0.25); overflow: hidden;
  }
  input {
    width: 100%; border: 0; border-bottom: 1px solid var(--rule); background: transparent; color: var(--ink);
    font: 17px var(--font-display); padding: 16px 18px; outline: none;
  }
  ul { list-style: none; margin: 0; padding: 6px; max-height: 50vh; overflow: auto; }
  button { display: flex; justify-content: space-between; align-items: center; width: 100%; padding: 8px 12px; border-radius: 7px; text-align: left; }
  button.sel { background: var(--accent-soft); }
  kbd { border: 0; font-family: var(--font-ui); }
  .none { padding: 10px 12px; color: var(--ink-faint); }
</style>
