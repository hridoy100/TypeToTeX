<script lang="ts">
  // Review comments: threads for the open file first, then the rest of the project.
  import { tick } from "svelte";
  import Avatar from "./Avatar.svelte";
  import Icon from "./Icon.svelte";
  import { openExternal, type Thread } from "../api";
  import { ago, collab } from "../collab.svelte";
  import { suggest } from "../suggest/suggest.svelte";
  import ModeSwitch from "./ModeSwitch.svelte";
  import SuggestionList from "./SuggestionList.svelte";
  import { app } from "../store.svelte";

  let { onShare }: { onShare: () => void } = $props();

  let showResolved = $state(false);
  let text = $state("");
  let answers = $state<Record<number, string>>({});
  let busy = $state(false);

  const files = $derived.by(() => {
    const groups = new Map<string, Thread[]>();
    for (const t of collab.threads) {
      if (t.resolved !== showResolved) continue;
      groups.set(t.anchor.path, [...(groups.get(t.anchor.path) ?? []), t]);
    }
    for (const g of groups.values()) g.sort((a, b) => a.anchor.line - b.anchor.line || a.number - b.number);
    return [...groups].sort(([a], [b]) => Number(b === app.active) - Number(a === app.active) || a.localeCompare(b));
  });

  // Picking a comment in the editor brings its thread into view here.
  $effect(() => {
    const n = collab.focused;
    if (n === null) return;
    tick().then(() => document.getElementById(`thread-${n}`)?.scrollIntoView({ block: "nearest" }));
  });

  async function during(work: () => Promise<boolean>) {
    if (busy) return false;
    busy = true;
    try {
      return await work();
    } finally {
      busy = false;
    }
  }

  async function post() {
    if (text.trim() && (await during(() => collab.post(text)))) text = "";
  }
  async function reply(t: Thread) {
    const body = answers[t.number]?.trim();
    if (body && (await during(() => collab.reply(t.number, body)))) answers[t.number] = "";
  }

  function onKey(e: KeyboardEvent, send: () => void) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault(); // also keeps it from compiling
      send();
    }
  }
  const focusOn = (el: HTMLElement) => el.focus();
</script>

<div class="review">
  {#if app.canEdit}<div class="mode"><ModeSwitch /></div>{/if}
  {#if suggest.files.length}
    <h2>Suggested changes</h2>
    <SuggestionList />
    <h2>Comments</h2>
  {:else if suggest.reviewing}
    <p class="hint">What you type and delete now becomes a suggestion. It appears here, for you and your co-authors to accept or reject.</p>
  {/if}
  {#if !collab.connected}
    <p class="hint">Comments let co-authors review your text without changing it. They are kept in the project's GitHub repository.</p>
    <button class="btn primary" onclick={onShare}>Share this project</button>
  {:else}
    {#if collab.peers.length}
      <div class="here">
        {#each collab.peers as p (p.login)}
          <div><Avatar login={p.login} size={18} /> <strong>{p.login}</strong> <span>{p.file ?? "here now"}</span></div>
        {/each}
      </div>
    {/if}

    {#if collab.draft}
      <div class="card on">
        <div class="place">{collab.draft.path}, line {collab.draft.line}</div>
        <blockquote>{collab.draft.quote}</blockquote>
        <textarea rows="3" placeholder="Write a comment" aria-label="Comment" bind:value={text} use:focusOn onkeydown={(e) => onKey(e, post)}></textarea>
        <div class="actions">
          <button class="btn primary" disabled={busy || !text.trim()} onclick={post}>Comment</button>
          <button class="btn" onclick={() => { collab.draft = null; text = ""; }}>Cancel</button>
        </div>
      </div>
    {/if}

    <div class="filter" role="group" aria-label="Show">
      <button class:on={!showResolved} aria-pressed={!showResolved} onclick={() => (showResolved = false)}>Open</button>
      <button class:on={showResolved} aria-pressed={showResolved} onclick={() => (showResolved = true)}>Resolved</button>
    </div>

    {#if collab.commentsError}<p class="error">{collab.commentsError}</p>{/if}

    {#each files as [path, threads] (path)}
      <h3 title={path}>{path}</h3>
      {#each threads as t (t.number)}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div class="card" class:on={collab.focused === t.number} id="thread-{t.number}" onclick={() => (collab.focused = t.number)}>
          <button class="quote" title="Show in the editor" onclick={() => collab.goTo(t)}>{t.anchor.quote}</button>
          {#each [{ author: t.author, body: t.body, at: t.at }, ...Object.values(t.replies)] as c, i (i)}
            <div class="said">
              <div class="who"><Avatar login={c.author} size={18} /> <strong>{c.author}</strong> <time title={new Date(c.at).toLocaleString()}>{ago(c.at)}</time></div>
              <p>{c.body}</p>
            </div>
          {/each}
          {#if collab.canComment}
            {#if collab.focused === t.number && !t.resolved}
              <textarea rows="2" placeholder="Reply" aria-label="Reply" bind:value={answers[t.number]} onkeydown={(e) => onKey(e, () => reply(t))}></textarea>
            {/if}
            <div class="actions">
              {#if answers[t.number]?.trim() && !t.resolved}<button class="btn primary" disabled={busy} onclick={() => reply(t)}>Reply</button>{/if}
              <button class="btn" disabled={busy} onclick={() => during(() => collab.resolve(t.number, !t.resolved))}><Icon name={t.resolved ? "refresh" : "check"} size={13} /> {t.resolved ? "Reopen" : "Resolve"}</button>
              <button class="btn" title="Open on GitHub" aria-label="Open on GitHub" onclick={() => openExternal(t.url)}><Icon name="arrow-right" size={13} /></button>
            </div>
          {/if}
        </div>
      {/each}
    {:else}
      {#if !collab.draft && !collab.commentsError}
        <p class="hint">{showResolved ? "No resolved comments." : collab.canComment ? "No open comments. Select some text in the editor and press Comment." : "No open comments."}</p>
      {/if}
    {/each}
  {/if}
</div>

<style>
  .review { height: 100%; overflow: auto; padding: 10px 12px 20px; }
  .mode { display: flex; margin-bottom: 12px; }
  h2 { margin: 16px 0 8px; font: 600 13px var(--font-ui); }
  .hint { color: var(--ink-faint); line-height: 1.5; margin: 6px 0 12px; }
  .here { display: grid; gap: 5px; margin-bottom: 12px; }
  .here div { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .here span:last-child { color: var(--ink-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .filter { display: flex; gap: 4px; margin-bottom: 8px; }
  .filter button { padding: 2px 9px; border-radius: 10px; font-size: 12px; color: var(--ink-faint); }
  .filter button.on { background: var(--accent-soft); color: var(--accent); }
  h3 { margin: 12px 0 6px; font: 500 12px var(--font-ui); color: var(--ink-soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card { margin-bottom: 8px; padding: 9px 10px; border: 1px solid var(--rule); border-radius: 9px; background: var(--paper-raised); }
  .card.on { border-color: var(--accent); }
  .place { font-size: 11.5px; color: var(--ink-faint); margin-bottom: 4px; }
  blockquote, .quote {
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden;
    width: 100%; margin: 0 0 8px; padding: 0 0 0 8px; border-left: 3px solid #f5b301;
    font: 11.5px/1.45 var(--font-mono); color: var(--ink-soft); text-align: left; overflow-wrap: anywhere;
  }
  .quote:hover { color: var(--accent); }
  .said { margin-top: 7px; }
  .who { display: flex; align-items: center; gap: 6px; min-width: 0; }
  time { color: var(--ink-faint); font-size: 11.5px; margin-left: auto; white-space: nowrap; }
  .said p { margin: 3px 0 0 24px; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.45; }
  textarea { width: 100%; margin-top: 8px; padding: 6px 8px; resize: vertical; font: inherit; color: var(--ink); background: var(--paper); border: 1px solid var(--rule); border-radius: 6px; }
  textarea:focus { outline: none; border-color: var(--accent); }
  .actions { display: flex; gap: 4px; margin-top: 6px; }
  .actions .btn { height: 25px; font-size: 12px; padding: 0 8px; }
  .btn:disabled { opacity: 0.5; cursor: default; }
  .error { color: var(--danger); font-size: 12.5px; line-height: 1.45; }
</style>
