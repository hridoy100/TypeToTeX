<script lang="ts">
  // The controls while something is read aloud. What's read isn't announced: a screen reader would talk at the same time.
  import { app } from "../store.svelte";
  import { reader, SPEEDS } from "../voice/reader.svelte";
  import { nearest } from "../voice/paper";
  import Icon from "./Icon.svelte";

  /** How wide the panel at the left is, to stay beside it: the chat has its Send button there. */
  let { beside = 0 }: { beside?: number } = $props();
  const paused = $derived(reader.phase === "paused");
  let bar: HTMLElement | undefined = $state();

  /** Put the cursor at the sentence that's read. */
  async function show() {
    const place = reader.place!;
    const text = await app.textOf(place.file);
    const at = nearest(text, place.source, place.from) ?? place.from;
    void app.revealLine(place.file, text.slice(0, at).split("\n").length);
  }
  function stop() {
    // The button goes away: give the keyboard back to the editor.
    const inside = bar?.contains(document.activeElement);
    reader.stop();
    if (inside) document.querySelector<HTMLElement>(".cm-content")?.focus();
  }
</script>

{#if reader.active}
  <section class="bar" aria-label="Reading aloud" style:--beside="{beside}px" bind:this={bar}>
    {#if reader.sections}<button aria-label="Previous section" title="Previous section" onclick={() => reader.skip(-1, "section")}><Icon name="section-back" /></button>{/if}
    <button aria-label="Previous sentence" title="Previous sentence" onclick={() => reader.skip(-1)}><Icon name="back" /></button>
    <button class="main" aria-label={paused ? "Go on reading" : "Pause"} title="{paused ? 'Go on reading' : 'Pause'} (Ctrl+Alt+R)" disabled={reader.phase === "loading"} onclick={() => reader.toggle()}><Icon name={paused ? "play-fill" : "pause"} /></button>
    <button aria-label="Next sentence" title="Next sentence" onclick={() => reader.skip(1)}><Icon name="chevron" /></button>
    {#if reader.sections}<button aria-label="Next section" title="Next section" onclick={() => reader.skip(1, "section")}><Icon name="section-next" /></button>{/if}
    <p>{reader.now || "Getting ready to read…"}</p>
    <select aria-label="Reading speed" title="Speed" value={String(app.settings.readSpeed)} onchange={(e) => reader.change({ readSpeed: +e.currentTarget.value })}>
      {#each SPEEDS as s (s)}<option value={String(s)}>{s}×</option>{/each}
    </select>
    {#if reader.place}<button class="word" title="Put the cursor at this sentence" onclick={show}>Go to it</button>{/if}
    <button aria-label="Stop reading" title="Stop (Esc)" onclick={stop}><Icon name="close" /></button>
  </section>
{/if}

<style>
  .bar {
    position: fixed; left: calc(50% + var(--beside) / 2); bottom: 18px; transform: translateX(-50%); z-index: 50; width: min(760px, 100vw - 32px - var(--beside)); box-sizing: border-box;
    display: flex; align-items: center; gap: 4px; padding: 7px 9px; border: 1px solid var(--rule); border-radius: 12px;
    background: var(--paper-raised); color: var(--ink); box-shadow: 0 10px 34px rgb(0 0 0 / 0.2);
  }
  p { flex: 1; min-width: 0; margin: 0 8px; font-size: 13px; line-height: 1.4; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  button { flex: none; min-width: 30px; height: 30px; display: grid; place-items: center; border-radius: 8px; color: var(--ink-soft); }
  button:hover { background: var(--accent-soft); color: var(--accent); }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .main { background: var(--accent); color: white; }
  .main:hover { background: var(--accent); color: white; filter: brightness(1.1); }
  .main:disabled { opacity: 0.5; }
  .word { padding: 0 9px; font-size: 12px; }
  select { padding: 4px 2px; border: 1px solid var(--rule); border-radius: 7px; background: var(--paper-raised); color: var(--ink); font: 12px var(--font-ui); }
  /* No room beside the panel: over it. */
  @media (max-width: 900px) { .bar { left: 50%; width: calc(100vw - 32px); } }
</style>
