<script lang="ts">
  // Both versions of the lines two people changed, side by side, with a choice for each.
  import Sheet from "./Sheet.svelte";
  import { api, type Choice, type Chunk, type ConflictDetail } from "../api";
  import { collab } from "../collab.svelte";
  import { assemble, conflictCount, context, type Pick } from "../conflicts";
  import { app, type Conflict } from "../store.svelte";

  let { open = $bindable(false) }: { open?: boolean } = $props();

  type Loaded = Conflict & { chunks: Chunk[] | null; detail?: ConflictDetail; disk?: string; mine?: string };
  let file = $state.raw<Loaded | null>(null);
  let picks = $state<Array<Pick | null>>([]);
  let busy = $state(false);
  let error = $state("");

  const left = $derived(picks.filter((p) => !p).length);

  $effect(() => {
    if (!open) {
      file = null;
      error = "";
    } else if (!file && !busy && !error) {
      if (app.conflicts.length) load(app.conflicts[0]);
      else open = false;
    }
  });

  async function load(c: Conflict) {
    busy = true;
    error = "";
    try {
      if (c.source === "github") {
        await app.save(c.path); // compare what is on screen, not an older save
        const detail = await api.conflict(c.path);
        file = { ...c, chunks: detail.chunks, detail };
      } else {
        const b = app.buffers[c.path];
        const disk = await api.readFile(c.path);
        file = { ...c, chunks: await api.mergeText(b.saved, b.text, disk), disk, mine: b.text };
      }
      picks = Array.from({ length: conflictCount(file.chunks ?? []) }, () => null);
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }

  async function finish(whole?: Pick) {
    const f = file;
    if (!f) return;
    busy = true;
    error = "";
    try {
      const text = f.chunks && assemble(f.chunks, whole ? picks.map(() => whole) : picks);
      if (f.detail) {
        const choice: Choice = f.chunks ? { keep: "text", text: text! } : { keep: whole! };
        const changed = await api.resolveConflict(f.detail, choice);
        app.conflicts = app.conflicts.filter((c) => c.path !== f.path);
        await app.onDiskChange(changed);
      } else {
        if (app.buffers[f.path]?.text !== f.mine) throw `${f.path} was edited in the meantime. Review it again.`;
        app.settle(f.path, text!, f.disk!);
        await app.save(f.path);
      }
      app.notify(`${f.path} is settled`);
      file = null;
      collab.soon();
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }

  const OPTIONS: Array<[Pick, string]> = [["mine", "Keep mine"], ["theirs", "Keep theirs"], ["both", "Keep both"]];
</script>

<Sheet title="Choose what to keep" bind:open width={920}>
  {#if file}
    <p class="lead">You and a co-author changed the same lines of <strong>{file.path}</strong>. Everything else is already combined.{#if app.conflicts.length > 1} {app.conflicts.length - 1} more after this one.{/if}</p>
    {#if file.chunks}
      <div class="heads"><span>Yours</span><span>{file.source === "github" ? "Theirs, on GitHub" : "Theirs, just arrived"}</span></div>
      {#each file.chunks as c, i (i)}
        {#if c.kind === "conflict"}
          {@const n = conflictCount(file.chunks.slice(0, i))}
          {@const before = file.chunks[i - 1]}
          {@const after = file.chunks[i + 1]}
          <div class="part">
            {#if before?.kind === "same"}<pre class="near">{context(before.text, "last")}</pre>{/if}
            <div class="sides">
              <pre class:kept={picks[n] === "mine" || picks[n] === "both"} class:dropped={picks[n] === "theirs"}>{c.mine || "(removed)"}</pre>
              <pre class:kept={picks[n] === "theirs" || picks[n] === "both"} class:dropped={picks[n] === "mine"}>{c.theirs || "(removed)"}</pre>
            </div>
            {#if after?.kind === "same"}<pre class="near">{context(after.text, "first")}</pre>{/if}
            <div class="choose" role="group" aria-label="Part {n + 1}">
              {#each OPTIONS as [id, name] (id)}
                <button class:on={picks[n] === id} aria-pressed={picks[n] === id} onclick={() => (picks[n] = id)}>{name}</button>
              {/each}
            </div>
          </div>
        {/if}
      {/each}
      <div class="foot">
        {#if picks.length > 1}
          <button class="btn" onclick={() => (picks = picks.map(() => "mine"))}>All mine</button>
          <button class="btn" onclick={() => (picks = picks.map(() => "theirs"))}>All theirs</button>
        {/if}
        <span class="grow"></span>
        {#if left}<span class="note">{left} left to choose</span>{/if}
        <button class="btn primary" disabled={busy || left > 0} onclick={() => finish()}>Save</button>
      </div>
    {:else}
      <p class="note">This file isn't text, so the two versions can't be shown side by side. Keeping both saves theirs next to yours with “(GitHub)” in the name.</p>
      <div class="foot">
        {#each OPTIONS as [id, name] (id)}<button class="btn" disabled={busy} onclick={() => finish(id)}>{name}</button>{/each}
      </div>
    {/if}
  {:else if !error}
    <p class="note">Loading both versions…</p>
  {/if}
  {#if error}
    <p class="error">{error}</p>
    <button class="btn" disabled={busy} onclick={() => { error = ""; file = null; }}>Try again</button>
  {/if}
</Sheet>

<style>
  .lead { color: var(--ink-soft); margin: 0 0 12px; line-height: 1.5; }
  .heads, .sides { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .heads { font-size: 12px; color: var(--ink-faint); margin-bottom: 4px; }
  .part { padding: 10px; margin-bottom: 12px; border: 1px solid var(--rule); border-radius: 10px; background: var(--paper); }
  pre { margin: 0; padding: 7px 9px; font: 12.5px/1.5 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; border-radius: 6px; }
  .sides pre { border: 1px solid var(--rule); background: var(--paper-raised); }
  .sides pre.kept { border-color: var(--accent); background: var(--accent-soft); }
  .sides pre.dropped { opacity: 0.45; }
  .near { color: var(--ink-faint); }
  .choose { display: flex; gap: 6px; margin-top: 8px; }
  .choose button { padding: 4px 12px; border: 1px solid var(--rule); border-radius: 7px; background: var(--paper-raised); }
  .choose button.on { background: var(--accent); border-color: var(--accent); color: white; }
  .foot { display: flex; align-items: center; gap: 8px; }
  .grow { flex: 1; }
  .note { color: var(--ink-faint); line-height: 1.5; }
  .error { color: var(--danger); }
  .btn:disabled { opacity: 0.5; cursor: default; }
</style>
