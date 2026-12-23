<script lang="ts">
  // In the editor's corner: whether suggestions are on, and the way to turn them on.
  import { app } from "../store.svelte";
  import { suggestions as s } from "../ai/suggestions.svelte";
  import Icon from "./Icon.svelte";

  const wanted = $derived(app.settings.ai.suggestions && !!app.active?.endsWith(".tex"));
  $effect(() => {
    // Look again when the choice of model changes.
    void [app.settings.ai.provider, app.settings.ai.model, app.settings.ai.serverUrl, app.settings.ai.serverModel, app.settings.ai.visionModel];
    if (!wanted) return;
    // Not while the app is starting: looking for a downloaded model loads a large library.
    const timer = setTimeout(() => void s.refresh(), 1500);
    return () => clearTimeout(timer);
  });
</script>

{#if wanted && s.model !== undefined}
  <button class={["chip", { working: s.working && s.model }]} onclick={() => app.openSettings()}
    title={s.model ? `Suggestions by ${s.model}. Pause after a space; Tab accepts, Esc dismisses. Click for settings.` : "Word suggestions are on. Suggesting whole sentences needs a model on this computer. Click to choose one."}>
    <Icon name="sparkle" size={12} />{#if !s.model}Suggest whole sentences{:else if s.working}Thinking…{:else}Autocomplete{/if}
  </button>
{/if}

<style>
  .chip {
    position: absolute; right: 18px; bottom: 10px; z-index: 4; display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px;
    border: 1px solid var(--rule); border-radius: 999px; background: var(--paper-raised); color: var(--ink-soft); font-size: 11.5px; opacity: 0.85;
  }
  .chip:hover, .chip:focus-visible { opacity: 1; color: var(--ink); }
  .working :global(svg) { animation: pulse 1s ease-in-out infinite; color: var(--accent); }
  @keyframes pulse { 50% { opacity: 0.35; } }
</style>
