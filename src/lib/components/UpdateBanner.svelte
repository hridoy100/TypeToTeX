<script lang="ts">
  import { updater } from "../updater.svelte";
  import { app } from "../store.svelte";
  import { onMount } from "svelte";

  // Check quietly a few seconds after launch, then every six hours.
  onMount(() => {
    updater.onMessage = (t) => app.notify(t);
    const first = setTimeout(() => updater.check(true), 4000);
    const again = setInterval(() => updater.check(true), 6 * 60 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(again); };
  });

  const show = $derived(!updater.dismissed && ["available", "downloading", "ready"].includes(updater.phase));

  async function install() {
    if (app.anyDirty) await app.saveAll();
    await updater.install();
  }
</script>

{#if show}
  <div class="update" role="status">
    {#if updater.phase === "available"}
      <div class="text"><strong>TypeToTeX {updater.version} is available.</strong><span>It installs in place and restarts the app.</span></div>
      <button class="btn ghost" onclick={() => (updater.dismissed = true)}>Later</button>
      <button class="btn primary" onclick={install}>Update now</button>
    {:else if updater.phase === "downloading"}
      <div class="text"><strong>Downloading {updater.version}…</strong>
        <span class="bar"><span style:width="{Math.round(updater.progress * 100)}%"></span></span>
      </div>
    {:else}
      <div class="text"><strong>Restarting into {updater.version}…</strong></div>
    {/if}
  </div>
{/if}

<style>
  .update {
    position: fixed; right: 16px; bottom: 16px; z-index: 70; display: flex; align-items: center; gap: 10px;
    max-width: 440px; padding: 12px 12px 12px 16px; border: 1px solid var(--rule); border-radius: 10px;
    background: var(--paper-raised); box-shadow: 0 12px 32px rgb(0 0 0 / 0.16);
  }
  .text { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 200px; }
  .text span { font-size: 12px; color: var(--ink-faint); }
  .bar { display: block; height: 4px; border-radius: 2px; background: var(--paper-sunk); overflow: hidden; margin-top: 4px; }
  .bar span { display: block; height: 100%; background: var(--accent); transition: width 0.2s; }
</style>
