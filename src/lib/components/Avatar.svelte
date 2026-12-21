<script lang="ts">
  // A person's initial in a colour of their own. No picture, so nothing is fetched.
  let { login, title = login, size = 24, onclick }: { login: string; title?: string; size?: number; onclick?: () => void } = $props();
  const hue = $derived([...login.toLowerCase()].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7));
</script>

<svelte:element this={onclick ? "button" : "span"} class="avatar" role={onclick ? "button" : "img"} aria-label={title} {title} {onclick}
  style:width="{size}px" style:height="{size}px" style:font-size="{Math.round(size * 0.48)}px" style:background="hsl({hue} 50% 40%)">{login.slice(0, 1).toUpperCase()}</svelte:element>

<style>
  .avatar { flex: none; display: inline-grid; place-items: center; border-radius: 50%; color: white; font-weight: 600; font-family: var(--font-ui); line-height: 1; }
</style>
