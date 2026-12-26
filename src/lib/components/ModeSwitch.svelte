<script lang="ts">
  // Editing changes the text; Reviewing turns what you type into suggestions.
  import Icon from "./Icon.svelte";
  import { suggest } from "../suggest/suggest.svelte";

  let { compact = false }: { compact?: boolean } = $props();
</script>

<div class="mode" class:compact role="group" aria-label="Mode">
  <button class:on={!suggest.reviewing} aria-pressed={!suggest.reviewing} title="Your edits change the text" onclick={() => suggest.setReviewing(false)}><Icon name="edit" size={13} />{#if !compact || !suggest.reviewing} Editing{/if}</button>
  <button class:on={suggest.reviewing} aria-pressed={suggest.reviewing} title="Your edits become suggestions that anyone who can edit accepts or rejects (Ctrl+Shift+A)" onclick={() => suggest.setReviewing(true)}><Icon name="comment" size={13} />{#if !compact || suggest.reviewing} Reviewing{/if}</button>
</div>

<style>
  .mode { flex: none; display: flex; padding: 2px; gap: 2px; border-radius: 8px; background: var(--paper-sunk); }
  button { display: flex; align-items: center; gap: 5px; height: 22px; padding: 0 8px; border-radius: 6px; font-size: 12px; color: var(--ink-faint); white-space: nowrap; }
  button:hover { color: var(--ink); }
  .on { background: var(--paper-raised); color: var(--ink); box-shadow: 0 1px 2px rgb(0 0 0 / 0.1); }
</style>
