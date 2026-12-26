<script lang="ts">
  import FileTree from "./FileTree.svelte";
  import OutlinePanel from "./OutlinePanel.svelte";

  import ReviewPanel from "./ReviewPanel.svelte";
  import ChatPanel from "./ChatPanel.svelte";
  import { aiOn } from "../ai/on";
  import { suggest } from "../suggest/suggest.svelte";
  import { collab } from "../collab.svelte";

  let { onShare, tab = $bindable("files") }: { tab?: "files" | "outline" | "review" | "chat"; onShare: () => void } = $props();
</script>

<div class="rail">
  <div class="tabs" role="tablist">
    <button role="tab" aria-selected={tab === "files"} class:on={tab === "files"} onclick={() => (tab = "files")}>Files</button>
    <button role="tab" aria-selected={tab === "outline"} class:on={tab === "outline"} onclick={() => (tab = "outline")}>Outline</button>
    <button role="tab" aria-selected={tab === "review"} class:on={tab === "review"} onclick={() => (tab = "review")}>Review{#if collab.openThreads.length + suggest.count}<span class="n">{collab.openThreads.length + suggest.count}</span>{/if}</button>
    {#if aiOn()}<button role="tab" aria-selected={tab === "chat"} class:on={tab === "chat"} onclick={() => (tab = "chat")}>Chat</button>{/if}
  </div>
  <div class="panel">
    {#if tab === "files"}<FileTree />{:else if tab === "outline"}<OutlinePanel />{:else if tab === "chat"}<ChatPanel />{:else}<ReviewPanel {onShare} />{/if}
  </div>
</div>

<style>
  .rail { height: 100%; display: flex; flex-direction: column; }
  .tabs { display: flex; gap: 14px; padding: 10px 16px 0; border-bottom: 1px solid var(--rule); flex: none; }
  .tabs button {
    font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-faint);
    padding: 4px 0 8px; border-bottom: 2px solid transparent; margin-bottom: -1px;
  }
  .tabs button:hover { color: var(--ink-soft); }
  .tabs button.on { color: var(--ink); border-bottom-color: var(--accent); }
  .n { margin-left: 5px; padding: 0 5px; border-radius: 8px; background: var(--accent-soft); color: var(--accent); letter-spacing: 0; }
  .panel { flex: 1; min-height: 0; }
</style>
