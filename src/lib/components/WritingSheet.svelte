<script lang="ts">
  // Improve writing: the text with each change marked; click a change to leave it out.
  import Sheet from "./Sheet.svelte";
  import ModelGate from "./ModelGate.svelte";
  import { writing as w } from "../writing/writing.svelte";
  import type { Mode } from "../writing/writing";

  const MODES: Array<[Mode, string]> = [["grammar", "Fix grammar"], ["clearer", "Make it clearer"], ["shorter", "Shorten"]];
</script>

<Sheet title="Improve writing" width={720} bind:open={() => w.isOpen, (v) => { if (!v) w.close(); }}>
  <div class="modes" role="group" aria-label="What to do">
    {#each MODES as [mode, name] (mode)}<button class="btn" aria-pressed={w.mode === mode} onclick={() => w.choose(mode)}>{name}</button>{/each}
  </div>
  <ModelGate run={w.run} purpose="Improving text" working={w.total > 1 ? `${w.run.name} is reading paragraph ${Math.min(w.done + 1, w.total)} of ${w.total}…` : `${w.run.name} is reading the text…`} onclose={() => w.close()} />
  {#if w.source && !w.problem}
    <div class="text">{#each w.parts as p, i (i)}{#if p.edit}<button class={["change", { off: !p.edit.on }]} aria-pressed={p.edit.on} title={p.edit.on ? "Click to leave this out" : "Click to make this change"} onclick={() => w.toggle(p.index)}>{#if p.text.trim()}<del>{p.text}</del>{/if}{#if p.edit.insert.trim()}<ins>{p.edit.insert}</ins>{/if}</button>{:else}{p.text}{/if}{/each}</div>
  {/if}
  {#if w.skipped.length}<p class="note">{w.total === 1 ? "The model's answer wasn't used" : `The model's answer wasn't used for ${w.skipped.length === 1 ? "one paragraph" : `${w.skipped.length} paragraphs`}`}: {[...new Set(w.skipped)].join("; ")}.{w.edits.length ? " Other corrections are shown." : ""}</p>{/if}
  {#if w.problem}<p class="bad" role="alert">{w.problem}</p>{/if}
  <footer>
    <span class="status" role="status">
      {#if w.finished && !w.edits.length && !w.skipped.length}Nothing to change.
      {:else if w.finished && w.edits.length}{w.chosen} of {w.edits.length} {w.edits.length === 1 ? "change" : "changes"} chosen. Click one to leave it out.{/if}
    </span>
    {#if w.finished}<button class="btn" onclick={() => w.again()}>Ask again</button>{/if}
    <button class="btn" onclick={() => w.close()}>{w.edits.length ? "Cancel" : "Close"}</button>
    <button class="btn primary" disabled={!w.finished || !w.chosen} onclick={() => w.apply()}>Apply</button>
  </footer>
</Sheet>

<style>
  .modes { display: flex; gap: 6px; margin: 4px 0 12px; }
  .modes .btn { border: 1px solid var(--rule); }
  .modes [aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); }
  .text { max-height: 46vh; overflow: auto; padding: 12px 14px; white-space: pre-wrap; overflow-wrap: anywhere; font: 13px/1.75 var(--font-mono); background: var(--paper-sunk); border-radius: 8px; }
  .change { display: inline; padding: 0 1px; font: inherit; text-align: left; white-space: pre-wrap; border-radius: 3px; user-select: text; }
  .change:hover { outline: 1px solid var(--accent); }
  del { color: var(--danger); background: color-mix(in srgb, var(--danger) 12%, transparent); }
  ins { color: #15803d; background: color-mix(in srgb, #16a34a 14%, transparent); text-decoration: none; }
  :global([data-theme="dark"]) ins { color: #4ade80; }
  .off del { color: inherit; background: none; text-decoration: none; }
  .off ins { opacity: 0.45; background: none; text-decoration: line-through; }
  p { margin: 10px 0 0; }
  .note { color: var(--ink-soft); }
  .bad { color: var(--danger); }
  footer { display: flex; align-items: center; gap: 8px; padding-top: 12px; }
  .status { flex: 1; color: var(--ink-soft); font-size: 13px; }
  .btn:disabled { opacity: 0.5; cursor: default; }
</style>
