<script lang="ts">
  // What AI Fix is doing for one error, and the change it proposes.
  import Icon from "./Icon.svelte";
  import { app } from "../store.svelte";
  import { aiOn, fixName } from "../ai/on";
  import { assistant, type FixState } from "../ai/assistant.svelte";
  import type { Diagnostic } from "../api";

  let { d, s }: { d: Diagnostic; s: FixState } = $props();

  const busy = $derived(["starting", "preparing", "thinking", "checking"].includes(s.phase));
  const describing = $derived(assistant.describes(d));
  const step = $derived(
    s.phase === "starting" ? (describing ? "Looking at the figure…" : "Reading the error…")
    : s.phase === "preparing" ? `Loading ${s.modelName}…`
    : s.phase === "thinking" ? (describing ? `${s.modelName} is describing the figure…` : s.attempt > 1 ? `Trying another fix with ${s.modelName}…` : `Asking ${s.modelName}…`)
    : s.phase === "checking" ? (describing ? "Checking that the document still compiles…" : "Checking the fix with TeX…")
    : "",
  );
  const percent = $derived(s.progress === null ? null : Math.round(s.progress * 100));
</script>

<div class="panel" role="region" aria-label={describing ? "Figure description" : fixName()}>
  {#if busy}
    <div class="line">
      <span class="spinner"></span>
      <span>{step}{#if percent !== null && s.phase === "preparing"} {percent}%{/if}</span>
      <span class="spacer"></span>
      <button class="btn" onclick={() => assistant.stop(d)}>Stop</button>
    </div>
    {#if s.phase === "preparing" && percent !== null}
      <div class="bar"><div style:width="{percent}%"></div></div>
      {#if s.progressText}<p class="fine">{s.progressText}</p>{/if}
    {/if}
  {:else if s.phase === "needs-download"}
    <p>{describing ? "Describing figures" : "AI Fix"} uses <b>{s.modelName}</b>, a model that runs on your computer. It needs a one-time download ({s.downloadSize}). Your document and figures never leave this computer.</p>
    <div class="actions">
      <button class="btn primary" onclick={() => assistant.fix(d, true)}>{describing ? "Download and describe" : "Download and fix"}</button>
      <button class="btn" onclick={() => app.openSettings()}>Choose a model…</button>
      <button class="btn" onclick={() => assistant.dismiss(d)}>Not now</button>
    </div>
  {:else if s.phase === "unavailable" || s.phase === "failed"}
    <p class:bad={s.phase === "failed"}>{s.message}</p>
    <div class="actions">
      {#if aiOn() && s.phase === "failed"}<button class="btn" onclick={() => assistant.fix(d)}>Try again</button>{/if}
      {#if aiOn()}<button class="btn" onclick={() => app.openSettings()}>AI settings…</button>{/if}
      <button class="btn" onclick={() => assistant.dismiss(d)}>Close</button>
    </div>
  {:else if s.phase === "done" && s.proposal && s.verdict}
    {@const p = s.proposal}
    {@const v = s.verdict}
    <div class="verdict {v.kind}">
      {#if describing}
        {v.kind === "failed" ? `Not confirmed: with it, TeX reports ${v.errors[0] ? `"${v.errors[0].message}"${v.errors[0].line ? ` at line ${v.errors[0].line}` : ""}` : "a problem"}.` : v.kind === "partial" ? `The document then reports: ${v.errors[0].message}` : "Drafted by the model: read it over before applying, since you know the figure best."}
      {:else if v.kind === "fixed"}
        Checked: with this change the error is gone.
      {:else if v.kind === "partial"}
        This removes the error, but TeX then reports: {v.errors[0].message}
      {:else}
        Not confirmed: TeX still reports this error with the change.
      {/if}
    </div>
    {#if p.source !== "description"}<p class="why">{p.explanation}</p>{:else if s.note}<p class="why">{s.note}</p>{/if}
    <div class="diff" aria-label="Proposed change">
      {#if p.usePackage}
        <div class="where">{app.mainFile}, preamble</div>
        <div class="add"><span class="n">+</span>\usepackage&#123;{p.usePackage}&#125;</div>
      {/if}
      {#if p.original.length || p.replacement.length}
        <div class="where">{p.file}, line {p.start}{p.original.length > 1 ? `–${p.end}` : ""}</div>
        {#each p.original as l, i (i)}<div class="del"><span class="n">{p.start + i}</span>{l || " "}</div>{/each}
        {#each p.replacement as l, i (i)}<div class="add"><span class="n">+</span>{l || " "}</div>{/each}
        {#if p.append?.length}<div class="where">{p.file}, at the end</div>{#each p.append as l, i (i)}<div class="add"><span class="n">+</span>{l}</div>{/each}{/if}
      {/if}
    </div>
    {#if s.other}<p class="why">Or is {p.file} part of a larger document? {s.other} is a complete one.</p>{/if}
    <div class="actions">
      <button class="btn primary" onclick={() => assistant.apply(d)}>{v.kind === "fixed" ? "Apply" : "Apply anyway"}</button>
      {#if s.other}<button class="btn" onclick={() => assistant.compileOther(d)}>Compile {s.other} instead</button>{/if}
      {#if p.source !== "rule"}<button class="btn" onclick={() => assistant.fix(d)}>Try again</button>{/if}
      {#if describing && s.note}<button class="btn" onclick={() => assistant.fix(d, false, true)}>Look at the image instead</button>{/if}
      <button class="btn" onclick={() => assistant.dismiss(d)}>Dismiss</button>
      <span class="spacer"></span>
      <span class="fine"><Icon name="sparkle" size={12} /> {s.modelName}</span>
    </div>
  {/if}
</div>

<style>
  .panel { min-width: 0; margin: 2px 8px 8px 26px; padding: 10px 12px; border: 1px solid var(--rule); border-radius: 8px; background: var(--paper-raised, var(--paper)); display: flex; flex-direction: column; gap: 8px; }
  p { margin: 0; color: var(--ink-soft); }
  p.bad { color: var(--danger); }
  .line, .actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .spacer { flex: 1; }
  .fine { font-size: 11.5px; color: var(--ink-faint); display: inline-flex; align-items: center; gap: 4px; }
  .btn.primary { background: var(--accent); color: white; border-color: var(--accent); }
  .spinner { width: 12px; height: 12px; border: 2px solid var(--accent-soft); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; flex: none; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .bar { height: 4px; border-radius: 2px; background: var(--paper-sunk); overflow: hidden; }
  .bar div { height: 100%; background: var(--accent); transition: width 0.2s; }
  .verdict { font-weight: 600; font-size: 12.5px; }
  .verdict.fixed { color: #15803d; }
  :global([data-theme="dark"]) .verdict.fixed { color: #4ade80; }
  .verdict.partial { color: #a16207; }
  :global([data-theme="dark"]) .verdict.partial { color: #facc15; }
  .verdict.failed { color: var(--danger); }
  .why { font-size: 12.5px; }
  .diff { font: 12px/1.55 var(--font-mono); border: 1px solid var(--rule); border-radius: 6px; overflow: auto; max-height: 220px; }
  .diff > div:not(.where) { white-space: pre-wrap; overflow-wrap: anywhere; padding: 0 8px 0 calc(3ch + 18px); text-indent: calc(-3ch - 10px); }
  .diff .where { font-family: inherit; color: var(--ink-faint); background: var(--paper-sunk); padding: 2px 8px; }
  .n { display: inline-block; min-width: 3ch; margin-right: 10px; color: var(--ink-faint); text-align: right; user-select: none; }
  .del { background: color-mix(in srgb, var(--danger) 12%, transparent); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--danger) 50%, transparent); }
  .add { background: color-mix(in srgb, #16a34a 14%, transparent); }
</style>
