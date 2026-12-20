<script lang="ts">
  import Icon from "./Icon.svelte";
  import { app } from "../store.svelte";
  import type { Diagnostic } from "../api";

  let open = $state(false);
  let showLog = $state(false);
  let showInfo = $state(false);

  const all = $derived(app.outcome?.diagnostics ?? []);
  const errors = $derived(all.filter((d) => d.severity === "error").length);
  const warnings = $derived(all.filter((d) => d.severity === "warning").length);
  const listed = $derived(showInfo ? all : all.filter((d) => d.severity !== "info"));

  // Open the drawer by itself when a build fails, so errors are never hidden.
  $effect(() => {
    if (app.outcome && !app.outcome.ok && !app.outcome.cancelled) open = true;
  });

  function go(d: Diagnostic) {
    if (d.file && d.line) app.revealLine(d.file, d.line);
  }

  const seconds = (ms: number) => (ms / 1000).toFixed(1);
</script>

{#if app.outcome || app.building}
  <section class="drawer" class:open>
    <button class="summary" onclick={() => (open = !open)} aria-expanded={open}>
      <span class="chev" class:open><Icon name="chevron" size={12} /></span>
      {#if app.building}
        <span class="spinner"></span><span>Typesetting…</span>
      {:else if app.outcome?.cancelled}
        <span>Compile stopped</span>
      {:else if app.outcome}
        <span class="state" class:bad={!app.outcome.ok}>{app.outcome.ok ? "Compiled" : "Compile failed"}</span>
        <span class="muted">{app.outcome.engine}{app.outcome.mode === "part" ? ` · ${app.outcome.part} only` : app.outcome.mode !== "full" ? ` · ${app.outcome.mode}` : ""} · {seconds(app.outcome.durationMs)}s</span>
      {/if}
      <span class="spacer"></span>
      {#if errors}<span class="pill err">{errors} {errors === 1 ? "error" : "errors"}</span>{/if}
      {#if warnings}<span class="pill warn">{warnings} {warnings === 1 ? "warning" : "warnings"}</span>{/if}
    </button>

    {#if open && app.outcome}
      <div class="body">
        <div class="filters">
          <label><input type="checkbox" bind:checked={showInfo} /> Show box warnings</label>
          <button class="btn" onclick={() => (showLog = !showLog)}>{showLog ? "Problems" : "Raw log"}</button>
        </div>
        {#if showLog}
          <pre class="log">{app.outcome.log}</pre>
        {:else if listed.length}
          <ul>
            {#each listed as d, i (i)}
              <li>
                <button class={d.severity} onclick={() => go(d)} disabled={!d.file || !d.line}>
                  <span class="sev"></span>
                  <span class="msg">{d.message}</span>
                  {#if d.file}<span class="where">{d.file}{d.line ? `:${d.line}` : ""}</span>{/if}
                </button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="clean">No problems found.</p>
        {/if}
      </div>
    {/if}
  </section>
{/if}

<style>
  .drawer { flex: none; border-top: 1px solid var(--rule); background: var(--paper); display: flex; flex-direction: column; max-height: 45%; }
  .summary { display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; width: 100%; text-align: left; flex: none; }
  .summary:hover { background: var(--paper-sunk); }
  .chev { display: inline-flex; transition: transform 0.12s; color: var(--ink-faint); }
  .chev.open { transform: rotate(90deg); }
  .state { font-weight: 600; color: #15803d; }
  :global([data-theme="dark"]) .state { color: #4ade80; }
  .state.bad { color: var(--danger); }
  .muted { color: var(--ink-faint); }
  .spacer { flex: 1; }
  .pill { font-size: 11px; padding: 1px 8px; border-radius: 99px; }
  .pill.err { background: color-mix(in srgb, var(--danger) 15%, transparent); color: var(--danger); }
  .pill.warn { background: color-mix(in srgb, #ca8a04 18%, transparent); color: #a16207; }
  :global([data-theme="dark"]) .pill.warn { color: #facc15; }
  .spinner { width: 12px; height: 12px; border: 2px solid var(--accent-soft); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .body { overflow: auto; min-height: 0; padding: 0 8px 8px; }
  .filters { display: flex; justify-content: space-between; align-items: center; padding: 2px 4px 6px; color: var(--ink-faint); font-size: 12px; }
  .filters label { display: flex; gap: 6px; align-items: center; }
  ul { list-style: none; margin: 0; padding: 0; }
  li button { display: flex; align-items: baseline; gap: 10px; width: 100%; padding: 6px 8px; border-radius: 6px; text-align: left; }
  li button:hover:not(:disabled) { background: var(--paper-sunk); }
  li button:disabled { cursor: default; }
  .sev { width: 8px; height: 8px; border-radius: 2px; flex: none; transform: translateY(-1px); }
  .error .sev { background: var(--danger); }
  .warning .sev { background: #ca8a04; }
  .info .sev { background: var(--ink-faint); }
  .msg { flex: 1; }
  .where { font: 12px var(--font-mono); color: var(--ink-faint); white-space: nowrap; }
  .log { font: 11.5px/1.5 var(--font-mono); white-space: pre-wrap; color: var(--ink-soft); margin: 0; padding: 4px; }
  .clean { color: var(--ink-faint); padding: 4px 8px; margin: 0; }
</style>
