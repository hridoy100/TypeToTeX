<script lang="ts">
  import { hueOf } from "../together/cursors";
  // A person's initial in a colour of their own. No picture, so nothing is fetched.
  let { login, title = login, size = 24, live = false, onclick }: { login: string; title?: string; size?: number; live?: boolean; onclick?: () => void } = $props();
  const hue = $derived(hueOf(login));
</script>

<svelte:element this={onclick ? "button" : "span"} class="avatar" class:live role={onclick ? "button" : "img"} aria-label={title} {title} {onclick}
  style:width="{size}px" style:height="{size}px" style:font-size="{Math.round(size * 0.48)}px" style:background="hsl({hue} 50% 40%)">{login.slice(0, 1).toUpperCase()}</svelte:element>

<style>
  .avatar { flex: none; display: inline-grid; place-items: center; border-radius: 50%; color: white; font-weight: 600; font-family: var(--font-ui); line-height: 1; }
  /* Connected for live editing. */
  .live { position: relative; }
  .live::after { content: ""; position: absolute; right: -2px; bottom: -2px; width: 34%; height: 34%; border-radius: 50%; background: #2fa866; box-shadow: 0 0 0 1.5px var(--paper); }
</style>
