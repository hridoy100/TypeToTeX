<script lang="ts">
  // A table or formula from a picture: the picture above, the copy below, corrected by hand.
  import Sheet from "./Sheet.svelte";
  import ModelGate from "./ModelGate.svelte";
  import { aiOn } from "../ai/on";
  import { pictures as p, type Kind } from "../pictures/pictures.svelte";

  const KINDS: Array<[Kind, string]> = [["table", "Table"], ["equation", "Formula"], ["image", "Insert the picture itself"]];
  const t = $derived(p.table);
  let input: HTMLInputElement | undefined = $state();

  function paste(e: ClipboardEvent) {
    if (!p.isOpen) return;
    const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
    if (!file) return;
    e.preventDefault();
    void p.take(file);
  }
  function drop(e: DragEvent) {
    e.preventDefault();
    const file = [...(e.dataTransfer?.files ?? [])].find((f) => f.type.startsWith("image/"));
    if (file) void p.take(file);
  }
</script>

<svelte:window onpaste={paste} />

<Sheet title={aiOn() ? "From a picture" : "Insert a picture"} width={840} bind:open={() => p.isOpen, (v) => { if (!v) p.close(); }}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class={["paper", { empty: !p.picture }]} ondragover={(e) => e.preventDefault()} ondrop={drop}>
    {#if p.picture}<img src={p.picture.url} alt={aiOn() ? "Your copy: what the model reads" : "The picture to insert"} />
    {:else}
      <p>Paste a screenshot here, or drop a picture.</p>
      <button class="btn choose" onclick={() => input?.click()}>Choose a file…</button>
      <input bind:this={input} type="file" accept="image/*" hidden onchange={(e) => { const f = e.currentTarget.files?.[0]; if (f) void p.take(f); }} />
    {/if}
  </div>

  {#if aiOn() && p.picture}
    <div class="kinds" role="group" aria-label="What's in the picture">
      <span>What's in it?</span>
      {#each KINDS as [kind, name] (kind)}<button class="btn" aria-pressed={p.kind === kind} onclick={() => p.choose(kind)}>{name}</button>{/each}
    </div>
  {/if}

  <ModelGate run={p.run} purpose="Reading pictures" working={p.kind === "table" && p.soFar ? `${p.run.name} is copying the table: ${p.soFar} ${p.soFar === 1 ? "row" : "rows"} so far…` : `${p.run.name} is reading the picture…`} onclose={() => p.close()} />

  {#if t || (p.kind === "equation" && p.formula)}
    <h3>Typeset copy</h3>
    <div class="paper proof">
      {#if p.proof}<img src={p.proof.url} alt="The copy as typeset" />{:else}<span class="wait">{p.busy ? "…" : "TeX made no picture of it."}</span>{/if}
    </div>
    <p class="warn"><b>Compare every {t ? "number" : "symbol"} with your picture.</b> TeX can tell that the copy compiles, not that it was read correctly.</p>
  {/if}

  {#if t}
    {#each t.notes as note (note)}<p class="bad">{note}</p>{/each}
    <h3>Correct the cells</h3>
    <div class="grid">
      <table>
        <tbody>
          {#each { length: t.rows } as _, row (row)}
            <tr>
              {#each t.cells as c, i (i)}
                {#if c.row === row}
                  <td rowspan={c.rows} colspan={c.cols} class={{ head: row < t.head }}>
                    <input value={c.text} size={Math.max(4, Math.min(28, c.text.length))} spellcheck="false" aria-label="Row {row + 1}, column {c.col + 1}" oninput={(e) => p.setCell(i, e.currentTarget.value)} />
                  </td>
                {/if}
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else if p.kind === "equation" && p.formula}
    <textarea rows={Math.min(8, p.formula.split("\n").length + 1)} spellcheck="false" aria-label="The formula's LaTeX" value={p.formula} oninput={(e) => p.setFormula(e.currentTarget.value)}></textarea>
    <label class="check"><input type="checkbox" checked={p.numbered} onchange={(e) => { p.numbered = e.currentTarget.checked; p.later(); }} /> Number it</label>
  {/if}

  {#if p.kind === "image"}
    <label class="field-row">Save it as <input class="field" spellcheck="false" bind:value={p.file} /></label>
    <label class="check"><input type="checkbox" bind:checked={p.asPdf} /> Save it as a PDF, at the same quality</label>
    {#if p.fileProblem}<p class="bad" role="alert">{p.fileProblem}</p>{/if}
  {/if}
  {#if t || p.kind === "image"}
    <label class="field-row">Caption <input class="field" value={p.caption} placeholder="You can add it later" oninput={(e) => { p.caption = e.currentTarget.value; if (t) p.later(); }} /></label>
  {/if}
  {#if t}
    <details>
      <summary>Show the LaTeX</summary>
      <pre>{p.latex}</pre>
    </details>
  {/if}

  {#if p.problem}<p class="bad" role="alert">{p.problem}</p>{/if}
  <footer>
    <span class="status" role="status">
      {#if p.busy}<span class="spinner"></span> {p.busy}
      {:else if p.check?.state === "checking"}<span class="spinner"></span> Checking the whole document…
      {:else if p.check?.state === "ok"}<span class="ok">The document compiles with it.</span>{#if p.added.length}{" "}Adds {p.added.join(", ")}.{/if}{#if p.tooWide}{" "}It's {p.tooWide} pt too wide{t ? ": make its text or columns smaller" : ""}.{/if}
      {:else if p.check?.state === "errors"}<span class="bad">With this, TeX reports: {p.check.errors[0].message}</span>
      {/if}
    </span>
    <button class="btn" onclick={() => p.close()}>Cancel</button>
    <button class="btn primary" disabled={!p.canInsert} onclick={() => p.insert()}>Insert</button>
  </footer>
</Sheet>

<style>
  /* Paper stays white in the dark theme, as it will print. */
  .paper { display: grid; place-items: center; padding: 8px; max-height: 250px; overflow: auto; background: white; border: 1px solid var(--rule); border-radius: 8px; }
  .paper img { display: block; max-width: 100%; max-height: 232px; object-fit: contain; }
  .proof img { max-height: none; }
  .empty { gap: 10px; padding: 34px; background: var(--paper-sunk); border-style: dashed; color: var(--ink-soft); }
  .empty p { margin: 0; }
  .choose { border: 1px solid var(--rule); background: var(--paper-raised); }
  .kinds { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 12px 0; color: var(--ink-soft); }
  .kinds .btn { border: 1px solid var(--rule); }
  .kinds [aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); }
  h3 { margin: 14px 0 6px; font-size: 13px; font-weight: 600; }
  p { margin: 8px 0; }
  .wait { color: #6b7280; }
  .warn { color: var(--ink-soft); font-size: 13px; }
  .warn b { color: var(--ink); }
  .bad { color: var(--danger); }
  .ok { color: #15803d; }
  :global([data-theme="dark"]) .ok { color: #4ade80; }
  .grid { max-height: 260px; overflow: auto; margin-bottom: 12px; }
  table { border-collapse: collapse; }
  td { padding: 0; border: 1px solid var(--rule); }
  td input { width: 100%; min-width: 48px; padding: 4px 7px; border: none; background: none; color: inherit; font: 12.5px var(--font-mono); }
  td input:focus { outline: 2px solid var(--accent); outline-offset: -2px; }
  .head { background: var(--paper-sunk); font-weight: 600; }
  textarea { width: 100%; box-sizing: border-box; padding: 9px; border: 1px solid var(--rule); border-radius: 8px; background: var(--paper-raised); color: var(--ink); font: 13px/1.5 var(--font-mono); resize: vertical; }
  .check { display: inline-flex; align-items: center; gap: 6px; margin: 8px 0; }
  .field-row { display: flex; align-items: center; gap: 10px; margin: 10px 0; color: var(--ink-soft); }
  .field-row input { flex: 1; }
  summary { cursor: pointer; color: var(--ink-soft); }
  pre { margin: 6px 0 0; padding: 10px; max-height: 200px; overflow: auto; font: 12px/1.5 var(--font-mono); background: var(--paper-sunk); border-radius: 8px; }
  footer { display: flex; align-items: center; gap: 8px; padding-top: 10px; }
  .status { flex: 1; min-width: 0; color: var(--ink-soft); font-size: 13px; }
  .btn:disabled { opacity: 0.5; cursor: default; }
  .spinner { display: inline-block; width: 11px; height: 11px; border: 2px solid var(--accent-soft); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; vertical-align: -1px; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
