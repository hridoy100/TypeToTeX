<script lang="ts">
  // What a model needs before it can work, and how it's getting on.
  import { app } from "../store.svelte";
  import type { ModelRun } from "../ai/run.svelte";

  let { run, purpose, working, onclose }: { run: ModelRun; purpose: string; working: string; onclose: () => void } = $props();
  const percent = $derived(run.progress === null ? null : Math.round(run.progress * 100));
  function settings() {
    onclose();
    app.openSettings();
  }
</script>

{#if run.busy}
  <div class="gate">
    <div class="line" role="status">
      <span class="spinner"></span>
      <span>{run.phase === "preparing" ? `Loading ${run.name || "the model"}…${percent === null ? "" : ` ${percent}%`}` : working}</span>
      <button class="btn" onclick={() => run.stop()}>Stop</button>
    </div>
    {#if run.phase === "preparing" && percent !== null}<div class="bar"><div style:width="{percent}%"></div></div>{/if}
    {#if run.phase === "preparing" && run.progressText}<p class="fine">{run.progressText}</p>{/if}
  </div>
{:else if run.phase === "needs-download"}
  <div class="gate" role="alert">
    <p>{purpose} uses <b>{run.name}</b>, a model that runs on your computer. It needs a one-time download ({run.message}). Your document never leaves this computer.</p>
    <button class="btn primary" onclick={() => run.retry(true)}>Download and go on</button>
    <button class="btn" onclick={settings}>Choose a model…</button>
  </div>
{:else if run.phase === "unavailable" || run.phase === "failed"}
  <div class="gate" role="alert">
    <p class="bad">{run.message}</p>
    <button class="btn" onclick={() => run.retry()}>Try again</button>
    <button class="btn" onclick={settings}>AI settings…</button>
  </div>
{/if}

<style>
  .gate { margin: 0 0 12px; padding: 12px; background: var(--paper-sunk); border-radius: 8px; }
  .line { display: flex; align-items: center; gap: 9px; }
  .line .btn { margin-left: auto; }
  .gate .btn:not(.primary) { border: 1px solid var(--rule); }
  p { margin: 0 0 10px; }
  .fine { margin: 6px 0 0; font-size: 12px; color: var(--ink-faint); }
  .bad { color: var(--danger); }
  .bar { height: 4px; margin-top: 9px; border-radius: 2px; background: var(--rule); overflow: hidden; }
  .bar div { height: 100%; background: var(--accent); }
  .spinner { flex: none; width: 12px; height: 12px; border: 2px solid var(--accent-soft); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
