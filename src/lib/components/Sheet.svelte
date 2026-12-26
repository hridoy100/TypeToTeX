<script lang="ts">
  // A centred dialog with a title bar. Closes on Escape or a click outside.
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  let { title, open = $bindable(false), width = 560, tabs, children }: { title: string; open?: boolean; width?: number; tabs?: Snippet; children: Snippet } = $props();

  let sheet = $state<HTMLDivElement>();
  let before: Element | null = null;
  $effect.pre(() => {
    if (open) before = document.activeElement;
  });
  // The keyboard and screen readers start in the dialog and return to where they were.
  $effect(() => {
    if (!open || !sheet) return;
    if (!sheet.contains(document.activeElement)) sheet.focus();
    return () => {
      const now = document.activeElement;
      if ((!now || now === document.body || !now.isConnected) && before instanceof HTMLElement && before.isConnected) before.focus();
    };
  });

  const REACHED = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
  /** Tab goes round inside the dialog, not to what's behind it. */
  function onTab(e: KeyboardEvent) {
    if (e.key !== "Tab" || e.defaultPrevented || !sheet) return;
    const all = [...sheet.querySelectorAll<HTMLElement>(REACHED)].filter((x) => x.tabIndex >= 0 && x.checkVisibility());
    const [first, last] = [all[0], all.at(-1)];
    const now = document.activeElement;
    if (e.shiftKey ? now === first || now === sheet : now === last) {
      e.preventDefault();
      (e.shiftKey ? last : first)?.focus();
    }
  }

  function onKey(e: KeyboardEvent) {
    if (open && e.key === "Escape") open = false;
  }
</script>

<svelte:window onkeydown={onKey} />

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="scrim" role="presentation" onclick={() => (open = false)}>
    <div bind:this={sheet} onkeydown={onTab} class={["sheet", { tabbed: !!tabs }]} role="dialog" aria-modal="true" aria-label={title} tabindex="-1" style:width="min({width}px, 94vw)" onclick={(e) => e.stopPropagation()}>
      <header>
        <h2>{title}</h2>
        <button class="btn" aria-label="Close" onclick={() => (open = false)}><Icon name="close" /></button>
      </header>
      {@render tabs?.()}
      <div class="content">{@render children()}</div>
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 65; background: rgb(20 18 30 / 0.3); display: grid; place-items: center; }
  .sheet {
    max-height: 86vh; display: flex; flex-direction: column;
    background: var(--paper-raised); border: 1px solid var(--rule); border-radius: 14px;
    box-shadow: 0 30px 80px rgb(0 0 0 / 0.25);
  }
  .sheet:focus { outline: none; }
  .tabbed { height: 560px; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 14px 14px 10px 22px; }
  h2 { margin-right: auto; font: 600 20px var(--font-display); margin-block: 0; }
  .content { padding: 4px 22px 22px; overflow: auto; }
  .tabbed .content { flex: 1; padding-top: 14px; }
</style>
