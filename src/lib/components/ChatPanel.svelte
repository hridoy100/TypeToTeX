<script lang="ts">
  // Chat: questions about the document, and answers whose LaTeX can be put into it.
  import { tick, untrack } from "svelte";
  import { app } from "../store.svelte";
  import { chat, placeIn, type Message, type Scope } from "../chat/chat.svelte";
  import type { TableData } from "../project/map";
  import { fits, inline, partsOf } from "../chat/chat";
  import { reader } from "../voice/reader.svelte";
  import ModelGate from "./ModelGate.svelte";
  import Icon from "./Icon.svelte";

  let box: HTMLTextAreaElement;
  let list: HTMLDivElement;
  const context = $derived(chat.context);
  const answering = $derived(chat.run.phase === "working" && chat.messages.at(-1)?.role === "assistant");
  const ideas = $derived([
    ...(chat.scope.startsWith("figure:") ? ["Describe it", "Make a table of its data", "What are the axes and their ranges?", "Check how it looks"] : [
    ...(chat.errors.length ? ["Why doesn't this compile?"] : []),
    ...(context?.selected ? ["Explain this", "Say this more clearly", "What's wrong with this?"] : ["What is this document about?", "What are the main results?", "What could I improve here?", ...(chat.figures.length ? ["What does Figure 1 show?"] : [])]),
    ]),
  ]);
  const sees = $derived(
    chat.scope === "project" ? "Looks through every file of your project."
      : chat.scope === "none" ? "Sees none of your document."
        : chat.scope === "here" ? `Sees ${context?.label ?? "nothing: open a file"}.`
          : chat.scope === "auto" ? (context?.selected ? `Sees ${context.label}.` : "Looks through your project, or around the cursor when you ask about “here”.") : "Looks at this figure.",
  );

  // Which figures there are changes with the text; wait until typing rests.
  $effect(() => {
    void [app.index, app.mainFile];
    const timer = setTimeout(() => void chat.refresh(), 400);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    void chat.asks;
    box.focus();
  });
  // Follow the answer as it comes, unless the user scrolled up to read.
  let follow = true;
  $effect(() => {
    void [chat.messages.length, chat.messages.at(-1)?.text, chat.run.phase];
    if (follow) void tick().then(() => list?.scrollTo({ top: list.scrollHeight }));
  });

  // Read each new answer aloud, for those who asked for it in Settings.
  let heard = chat.announced;
  $effect(() => {
    if (chat.announced === heard) return;
    heard = chat.announced;
    const text = chat.messages.at(-1)?.text;
    if (heard && text && untrack(() => app.settings.readAnswers)) void untrack(() => reader.answer(text));
  });

  function send(question?: string) {
    follow = true;
    void chat.send(question);
  }
  function key(e: KeyboardEvent) {
    if (e.key === "Escape" && !e.isComposing) {
      // Back to writing, without a way through every button in between.
      e.preventDefault();
      document.querySelector<HTMLElement>(".cm-content")?.focus();
      return;
    }
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    send();
  }
  const sourceNamed = (m: Message, n: string) => m.sources?.find((s) => s.number === +n);
  /** Rows and columns as spreadsheets take them. */
  const tabbed = (t: TableData) => [t.columns, ...t.rows].map((r) => r.join("\t")).join("\n");
  async function copy(text: string) {
    await navigator.clipboard.writeText(text);
    app.notify("Copied.");
  }
</script>

<div class="chat">
  <!-- The whole answer once it's there: hearing it grow word by word would be useless. -->
  <div class="unseen" aria-live="polite">{chat.run.phase === "working" && !chat.announced ? "Thinking" : app.settings.readAnswers ? "" : chat.announced}</div>
  <div class="list" bind:this={list} onscroll={() => (follow = list.scrollHeight - list.scrollTop - list.clientHeight < 40)}>
    {#if !chat.messages.length}
      <p class="hello">Ask about your project and get answers with links to the places they come from. Ask about a figure, LaTeX or an error too. Select text first to ask about just that part.</p>
    {/if}
    {#each chat.messages as m, i (i)}
      {#if m.role === "user"}
        <div class="mine"><h3 class="unseen">You asked</h3><p>{m.text}</p>{#if m.about}<small>with {m.about}</small>{/if}</div>
        {#if m.sources && i === chat.messages.length - 1 && !chat.run.busy}
          <!-- No answer yet, or no model: the places found are useful by themselves. -->
          <div class="found"><p>These places fit your question:</p>{@render places(m)}</div>
        {/if}
      {:else}
        <div class="reply">
          <h3 class="unseen">Answer</h3>
          {#each partsOf(m.text) as part, j (j)}
            {@const key = `${i}.${j}`}
            {#if part.kind === "text"}
              {#each part.text.split("\n") as line, k (k)}
                {@const item = /^\s*(?:([-*•])|(\d+[.)]))\s+(.*)$/.exec(line)}
                {#if line.trim()}<p class={{ item }}>{#if item}<span>{item[2] ?? "•"}</span>{/if}<span>{#each inline(item ? item[3] : line.replace(/^#+\s+(.*)$/, "**$1**")) as t, n (n)}{#if t.kind === "source"}{@const s = sourceNamed(m, t.text)}{#if s}<button class="cite" title="{s.name}: {placeIn(s)}" aria-label="Source {s.number}: {s.name}, {placeIn(s)}" onclick={() => app.revealLine(s.file, s.line)}>{t.text}</button>{:else if !m.sources && !answering}[{t.text}]{/if}{:else if t.kind === "code"}<code>{t.text}</code>{:else if t.kind === "bold"}<b>{t.text}</b>{:else if t.kind === "italic"}<i>{t.text}</i>{:else}{t.text}{/if}{/each}</span></p>{/if}
              {/each}
            {:else if part.kind === "table"}
              <div class="code">
                <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                <div class="table" role="region" aria-label="Table, scrollable" tabindex="0">
                  <table>
                    <thead><tr>{#each part.table.columns as c, n (n)}<th scope="col">{c}</th>{/each}</tr></thead>
                    <tbody>{#each part.table.rows as r, n (n)}<tr>{#each r as c, k (k)}{#if k === 0}<th scope="row">{c}</th>{:else}<td>{c}</td>{/if}{/each}</tr>{/each}</tbody>
                  </table>
                </div>
                {#if !(answering && i === chat.messages.length - 1)}<div class="does"><button class="btn" aria-label="Copy the table" onclick={() => copy(tabbed(part.table))}>Copy</button></div>{/if}
              </div>
            {:else}
              <div class="code">
                <pre>{part.text}</pre>
                {#if !part.open}
                  <div class="does">
                    {#if m.target && fits(part, m.target.path)}<button class="btn strong" disabled={!!chat.trying} onclick={() => chat.use(key, part.text, m.target!)}>Replace the selection</button>
                    {:else if fits(part, app.active)}<button class="btn strong" disabled={!!chat.trying} onclick={() => chat.use(key, part.text, null)}>Insert at the cursor</button>{/if}
                    <button class="btn" onclick={() => copy(part.text)}>Copy</button>
                    {#if chat.trying === key}<span class="spinner"></span><span role="status">Checking with TeX…</span>{/if}
                  </div>
                  {#if chat.trouble?.key === key}
                    <p class="bad" role="alert">{chat.trouble.message}{#if chat.trouble.force}<button class="btn" onclick={chat.trouble.force}>Use it anyway</button>{/if}</p>
                  {/if}
                {:else if !(answering && i === chat.messages.length - 1)}<p class="bad">The answer was cut off here.</p>{/if}
              </div>
            {/if}
          {/each}
          {#if m.text.trim() && !(answering && i === chat.messages.length - 1)}
            <button class="listen" onclick={() => reader.answer(m.care ? `${m.text}\n\nNote: ${m.care}` : m.text)}><Icon name="speaker" size={14} />Read aloud</button>
          {/if}
          {#if m.care}<p class="care">{m.care}</p>{/if}
          {#if m.sources?.length}{@render places(m)}{/if}
        </div>
      {/if}
    {/each}
    <ModelGate run={chat.run} purpose="The chat" working={chat.drawing ? "Typesetting the drawing…" : chat.checking ? "Checking the answer…" : answering ? "Answering…" : `${chat.run.name} is thinking…`} onclose={() => {}} />
  </div>

  <div class="ask">
    {#if !chat.run.busy && !chat.draft}
      <div class="ideas">{#each ideas as idea (idea)}<button onclick={() => send(idea)}>{idea}</button>{/each}</div>
    {/if}
    <textarea bind:this={box} bind:value={chat.draft} rows="3" placeholder="Ask something…" aria-label={chat.aboutFigure ? `Your message about ${chat.aboutFigure}` : "Your message"} aria-describedby="chat-sees" onkeydown={key}></textarea>
    <div class="row">
      <label><span>About</span>
        <select value={chat.scope} onchange={(e) => (chat.scope = e.currentTarget.value as Scope)} aria-describedby="chat-sees">
          <option value="auto">Whatever fits the question</option>
          <option value="project">The whole project</option>
          <option value="here">{context?.selected ? "Your selection" : "Around the cursor"}</option>
          <option value="none">Nothing of mine</option>
          {#if chat.figures.length}<optgroup label="A figure">{#each chat.figures as f (f.scope)}<option value={f.scope}>{f.name.length > 70 ? `${f.name.slice(0, 68)}…` : f.name}</option>{/each}</optgroup>{/if}
        </select>
      </label>
      {#if chat.messages.length}<button class="small" aria-label="Clear the chat" title="Clear the chat" onclick={() => chat.clear()}><Icon name="trash" size={14} /></button>{/if}
      <button class="btn primary" disabled={!chat.draft.trim() || chat.run.busy} onclick={() => send()}>Send</button>
    </div>
    <p class="fine" id="chat-sees">{sees} Runs on this computer. Check what it says.</p>
  </div>
</div>

{#snippet places(m: Message)}
  <ul class="places" aria-label="Places in your project">
    {#each m.sources ?? [] as s (s.number)}<li><button onclick={() => app.revealLine(s.file, s.line)}><b>{s.number}</b><span>{s.name}<small>{placeIn(s)}</small></span></button></li>{/each}
  </ul>
{/snippet}

<style>
  .unseen { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .cite { min-width: 17px; margin: 0 1px; padding: 0 4px; border-radius: 5px; background: var(--accent-soft); color: var(--accent); font: 600 11px/16px var(--font-ui); vertical-align: 1px; }
  .cite:hover { background: var(--accent); color: var(--paper-raised); }
  .places { margin: 6px 0 0; padding: 0; list-style: none; border-top: 1px solid var(--rule); }
  .places button { width: 100%; display: flex; gap: 8px; padding: 5px 4px; text-align: left; font-size: 12px; line-height: 1.4; border-radius: 6px; }
  .places button:hover { background: var(--accent-soft); }
  .places b { flex: none; color: var(--accent); }
  .places span { min-width: 0; overflow-wrap: anywhere; }
  .places small { display: block; color: var(--ink-soft); font-size: 11px; }
  .found { margin-bottom: 14px; }
  .found p { margin: 0; color: var(--ink-soft); font-size: 12px; }
  .listen { display: flex; align-items: center; gap: 5px; margin: -2px 0 6px; padding: 2px 6px 2px 2px; border-radius: 6px; color: var(--ink-soft); font-size: 12px; }
  .listen:hover { color: var(--accent); }
  .care { margin: 4px 0 6px; padding: 5px 9px; border-left: 3px solid var(--danger); background: var(--paper-sunk); font-size: 12px; }
  select { min-width: 0; flex: 1; padding: 4px 6px; border: 1px solid var(--rule); border-radius: 6px; background: var(--paper-raised); color: var(--ink); font: 12px var(--font-ui); }
  .chat { height: 100%; display: flex; flex-direction: column; font-size: 13px; line-height: 1.5; }
  .list { flex: 1; min-height: 0; overflow: auto; padding: 14px; }
  p { margin: 0 0 8px; overflow-wrap: anywhere; }
  .hello { color: var(--ink-soft); }
  .mine { width: fit-content; max-width: 92%; margin: 0 0 12px auto; padding: 7px 11px; border-radius: 12px 12px 3px 12px; background: var(--accent-soft); }
  .mine p { margin: 0; white-space: pre-wrap; }
  .mine small { color: var(--ink-soft); font-size: 11px; }
  .reply { margin-bottom: 14px; user-select: text; }
  .item { display: flex; gap: 7px; }
  .item span:first-child { flex: none; color: var(--ink-soft); }
  code { padding: 1px 4px; border-radius: 4px; background: var(--paper-sunk); font: 12px var(--font-mono); }
  .code { margin: 0 0 10px; border: 1px solid var(--rule); border-radius: 8px; background: var(--paper-sunk); overflow: hidden; }
  pre { margin: 0; padding: 9px 11px; max-height: 260px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.55 var(--font-mono); }
  .table { overflow: auto; max-height: 320px; }
  .table:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; line-height: 1.4; font-variant-numeric: tabular-nums; }
  th, td { padding: 5px 9px; border-bottom: 1px solid var(--rule); text-align: left; }
  tbody tr:last-child > * { border-bottom: 0; }
  .does { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 4px 6px; border-top: 1px solid var(--rule); color: var(--ink-soft); font-size: 12px; }
  .does .btn, .bad .btn { padding: 3px 8px; font-size: 12px; }
  .strong { color: var(--accent); font-weight: 600; }
  .bad { margin: 0; padding: 6px 11px; color: var(--danger); font-size: 12px; }
  .bad .btn { margin-left: 6px; border: 1px solid var(--rule); color: var(--ink); }
  .ask { flex: none; padding: 10px 12px 8px; border-top: 1px solid var(--rule); }
  .ideas { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 8px; }
  .ideas button { padding: 3px 9px; border: 1px solid var(--rule); border-radius: 999px; color: var(--ink-soft); font-size: 12px; }
  .ideas button:hover { color: var(--accent); border-color: var(--accent); }
  textarea { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid var(--rule); border-radius: 8px; background: var(--paper-raised); color: var(--ink); font: 13px/1.45 var(--font-ui); resize: vertical; }
  textarea:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
  .row { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
  .row label { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; color: var(--ink-soft); font-size: 12px; line-height: 1.3; }
  .small { padding: 5px; color: var(--ink-faint); }
  .small:hover { color: var(--danger); }
  .fine { margin: 6px 0 0; color: var(--ink-faint); font-size: 11px; }
  .btn:disabled { opacity: 0.5; cursor: default; }
  .spinner { width: 10px; height: 10px; margin-left: 4px; border: 2px solid var(--accent-soft); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
