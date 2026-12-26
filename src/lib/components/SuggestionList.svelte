<script lang="ts">
  // Everyone's suggested changes, file by file, to accept or reject.
  import { tick } from "svelte";
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";
  import { confirmAction } from "../api";
  import { ago } from "../collab.svelte";
  import { app } from "../store.svelte";
  import { suggest } from "../suggest/suggest.svelte";

  const files = $derived([...suggest.files].sort((a, b) => Number(b.path === app.active) - Number(a.path === app.active) || a.path.localeCompare(b.path)));

  $effect(() => {
    const id = suggest.focused;
    if (id) tick().then(() => document.getElementById(`change-${id}`)?.scrollIntoView({ block: "nearest" }));
  });

  async function all(path: string, accept: boolean) {
    const f = files.find((f) => f.path === path)!;
    const n = f.list.length;
    if (n > 1 && !(await confirmAction(`${accept ? "Accept" : "Reject"} all ${n} suggested changes in ${path}?`))) return;
    await suggest.decide(path, f.list.flatMap((s) => s.ids), accept);
  }
  const short = (text: string) => (text.length > 160 ? `${text.slice(0, 160)}…` : text).replace(/\n/g, "⏎");
</script>

{#each files as { path, list, line } (path)}
  <div class="head">
    <h3 title={path}>{path}</h3>
    {#if app.canEdit}
      <button title="Accept every suggested change in this file" onclick={() => all(path, true)}>Accept all</button>
      <button title="Reject every suggested change in this file" onclick={() => all(path, false)}>Reject all</button>
    {/if}
  </div>
  {#each list as s, i (s.ids.join() + i)}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="card" class:on={s.ids.includes(suggest.focused ?? "")} id="change-{s.ids[0]}" onclick={() => (suggest.focused = s.ids[0])}>
      <div class="who"><Avatar login={s.author} size={18} /> <strong>{s.author}</strong> <time title={new Date(s.at).toLocaleString()}>{ago(new Date(s.at).toISOString())}</time></div>
      <button class="what" title="Show in the editor" onclick={() => app.revealLine(path, line(s.from))}>
        {#if s.removed}<del>{short(s.removed)}</del>{/if}{#if s.removed && s.added}&nbsp;{/if}{#if s.added}<ins>{short(s.added)}</ins>{/if}
      </button>
      {#if app.canEdit}
        <div class="actions">
          <button class="btn" onclick={() => suggest.decide(path, s.ids, true)}><Icon name="check" size={13} /> Accept</button>
          <button class="btn" onclick={() => suggest.decide(path, s.ids, false)}><Icon name="close" size={13} /> Reject</button>
        </div>
      {/if}
    </div>
  {/each}
{/each}

<style>
  .head { display: flex; align-items: center; gap: 8px; margin: 12px 0 6px; }
  h3 { flex: 1; margin: 0; font: 500 12px var(--font-ui); color: var(--ink-soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .head button { flex: none; font-size: 11.5px; color: var(--ink-faint); }
  .head button:hover { color: var(--accent); }
  .card { margin-bottom: 8px; padding: 9px 10px; border: 1px solid var(--rule); border-radius: 9px; background: var(--paper-raised); }
  .card.on { border-color: var(--accent); }
  .who { display: flex; align-items: center; gap: 6px; min-width: 0; }
  time { color: var(--ink-faint); font-size: 11.5px; margin-left: auto; white-space: nowrap; }
  .what { display: block; width: 100%; margin-top: 7px; font: 12px/1.5 var(--font-mono); text-align: left; overflow-wrap: anywhere; }
  del { color: var(--danger); }
  ins { color: #15803d; text-decoration: none; background: color-mix(in srgb, #15803d 12%, transparent); border-radius: 3px; }
  :global([data-theme="dark"]) ins { color: #5fcf8a; }
  .actions { display: flex; gap: 4px; margin-top: 7px; }
  .actions .btn { height: 25px; font-size: 12px; padding: 0 8px; }
</style>
