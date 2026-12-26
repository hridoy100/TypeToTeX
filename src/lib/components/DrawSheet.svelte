<script lang="ts">
  // Draw a figure: describe it, look at it, ask for changes, insert it.
  import Sheet from "./Sheet.svelte";
  import ModelGate from "./ModelGate.svelte";
  import { app } from "../store.svelte";
  import { draw as d } from "../draw/draw.svelte";
  import { inWords } from "../draw/latex";
  import type { Kind } from "../draw/plan";

  const KINDS: Array<[Kind, string, string]> = [
    ["diagram", "Diagram", "For example: The camera sends images to a detector, which passes boxes to a tracker. The tracker sends lost objects back to the detector."],
    ["chart", "Chart", "For example: Bar chart of accuracy (%): BERT 81.2, RoBERTa 84.5, ours 88.9. You can also paste rows from a table, or give a formula."],
    ["free", "Other drawing", "For example: A right triangle with sides a, b and c, and the angle between a and c marked θ."],
  ];
  const hint = $derived(KINDS.find(([k]) => k === d.kind)![2]);

  function key(e: KeyboardEvent, change: boolean) {
    if (e.key !== "Enter" || e.isComposing || !(change || e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    if (!d.run.busy) d.start(change);
  }
  async function copy() {
    await navigator.clipboard.writeText(d.drawn!.code);
    app.notify("Copied.");
  }
</script>

<Sheet title="Draw a figure" width={840} bind:open={() => d.isOpen, (v) => { if (!v) d.close(); }}>
  <div class="kinds" role="group" aria-label="What to draw">
    {#each KINDS as [kind, name] (kind)}<button class="btn" aria-pressed={d.kind === kind} onclick={() => d.choose(kind)}>{name}</button>{/each}
  </div>
  <textarea rows="4" aria-label="Describe the figure" placeholder={hint} bind:value={d.description} onkeydown={(e) => key(e, false)}></textarea>
  <div class="ask">
    <span>{d.kind === "diagram" ? "Name the parts and what leads to what." : d.kind === "chart" ? "Give every value. The model may not make any up." : "The model draws this freehand. Small models often get it wrong; a large one does better."}</span>
    <button class="btn" class:primary={!d.drawn} disabled={!d.description.trim() || d.run.busy} onclick={() => d.start()}>{d.drawn ? "Draw it again" : "Draw it"}</button>
  </div>

  <ModelGate run={d.run} purpose="Drawing figures" working={`${d.run.name} is working out the figure…`} onclose={() => d.close()} />

  {#if d.drawn}
    <div class="paper">
      {#if d.proof}<img src={d.proof.url} alt={d.drawn.plan ? inWords(d.drawn.plan) : "The drawing as typeset"} />{:else}<span class="wait">{d.busy ? "…" : "TeX made no picture of it."}</span>{/if}
    </div>
    {#if d.missing.length}<p class="bad">In your description but not in the chart: {d.missing.slice(0, 8).join(", ")}{d.missing.length > 8 ? "…" : ""}. Check that no value is missing.</p>{/if}
    <div class="ask">
      <input class="field" aria-label="What to change" placeholder={d.kind === "chart" ? "Change something: make it a line chart, use a log axis…" : "Change something: make the detector blue, go from left to right…"} bind:value={d.request} onkeydown={(e) => key(e, true)} />
      <button class="btn" disabled={!d.request.trim() || d.run.busy} onclick={() => d.start(true)}>Change it</button>
      {#if d.canGoBack}<button class="btn" onclick={() => d.back()}>Undo change</button>{/if}
    </div>
    <label class="field-row">Caption <input class="field" value={d.caption} placeholder="You can add it later" oninput={(e) => d.setCaption(e.currentTarget.value)} /></label>
    <details>
      <summary>Show the LaTeX</summary>
      <pre>{d.drawn.code}</pre>
      <button class="btn" onclick={copy}>Copy</button>
    </details>
    <p class="fine"><b>{d.kind === "chart" ? "Compare every value with yours" : "Check it against what you meant"}</b> before you use it. Many journals ask you to say when AI helped to make a figure, and some don't accept such figures.</p>
  {/if}

  {#if d.problem}<p class="bad" role="alert">{d.problem}</p>{/if}
  <footer>
    <span class="status" role="status">
      {#if d.busy}<span class="spinner"></span> {d.busy}
      {:else if d.check?.state === "checking"}<span class="spinner"></span> Checking the whole document…
      {:else if d.check?.state === "ok"}<span class="ok">The document compiles with it.</span>{#if d.added.length}{" "}Adds {d.added.join(", ")}.{/if}{#if d.tooWide}{" "}It's {d.tooWide} pt too wide: ask for a narrower one.{/if}
      {:else if d.check?.state === "errors"}<span class="bad">With this, TeX reports: {d.check.errors[0].message}</span>
      {/if}
    </span>
    <button class="btn" onclick={() => d.close()}>Cancel</button>
    <button class="btn primary" disabled={!d.canInsert} onclick={() => d.insert()}>Insert</button>
  </footer>
</Sheet>

<style>
  .kinds { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 10px; }
  .kinds .btn, .ask .btn:not(.primary), details .btn { border: 1px solid var(--rule); }
  .kinds [aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); }
  textarea { width: 100%; box-sizing: border-box; padding: 9px; border: 1px solid var(--rule); border-radius: 8px; background: var(--paper-raised); color: var(--ink); font: 13px/1.5 var(--font-ui); resize: vertical; }
  .ask { display: flex; align-items: center; gap: 8px; margin: 8px 0 12px; color: var(--ink-soft); font-size: 13px; }
  .ask span, .ask .field { flex: 1; min-width: 0; }
  /* Paper stays white in the dark theme, as it will print. */
  .paper { display: grid; place-items: center; padding: 8px; max-height: 300px; overflow: auto; background: white; border: 1px solid var(--rule); border-radius: 8px; }
  .paper img { display: block; max-width: 100%; max-height: 282px; object-fit: contain; }
  .wait { color: #6b7280; }
  .field-row { display: flex; align-items: center; gap: 10px; margin: 10px 0; color: var(--ink-soft); }
  .field-row input { flex: 1; }
  summary { cursor: pointer; color: var(--ink-soft); }
  pre { margin: 6px 0; padding: 10px; max-height: 200px; overflow: auto; font: 12px/1.5 var(--font-mono); background: var(--paper-sunk); border-radius: 8px; }
  p { margin: 8px 0; }
  .fine { color: var(--ink-soft); font-size: 12.5px; }
  .bad { color: var(--danger); }
  .ok { color: #15803d; }
  :global([data-theme="dark"]) .ok { color: #4ade80; }
  footer { position: sticky; bottom: -1px; display: flex; align-items: center; gap: 8px; padding: 10px 0; background: var(--paper-raised); }
  .status { flex: 1; min-width: 0; color: var(--ink-soft); font-size: 13px; }
  .btn:disabled { opacity: 0.5; cursor: default; }
  .spinner { display: inline-block; width: 11px; height: 11px; border: 2px solid var(--accent-soft); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; vertical-align: -1px; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
