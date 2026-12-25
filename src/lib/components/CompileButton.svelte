<script lang="ts">
  // Compile, with a menu beside it for the compile mode and related options.
  import Icon from "./Icon.svelte";
  import { app } from "../store.svelte";
  import { COMPILE_MODES, type CompileMode } from "../compileModes";

  let open = $state(false);
  let root: HTMLDivElement;
  let menu: HTMLDivElement | undefined = $state();
  const mode = $derived(COMPILE_MODES.find((m) => m.id === app.settings.compileMode) ?? COMPILE_MODES[0]);

  function toggle() {
    open = !open;
    if (open) queueMicrotask(() => menu?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
  }

  function choose(id: CompileMode) {
    app.updateSettings({ compileMode: id });
    open = false;
    app.compile(id);
  }

  function onKey(e: KeyboardEvent) {
    if (!open || !menu) return;
    const items = [...menu.querySelectorAll<HTMLElement>("[role^=menuitem]")];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") { open = false; e.stopPropagation(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  }
</script>

<svelte:window onpointerdown={(e) => open && !root.contains(e.target as Node) && (open = false)} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="split" bind:this={root} onkeydown={onKey}>
  {#if app.building}
    <button class="btn stop" onclick={() => app.cancelCompile()}><span class="spin"></span> Stop</button>
  {:else}
    <button class="btn go main" aria-label="Compile" title={app.mainFile ? `Compile ${app.mainFile} (${mode.name}) · Ctrl+Enter` : "Compile · Ctrl+Enter"} onclick={() => app.compile()}>
      <Icon name="play-fill" />{#if mode.short}<span class="mode">{mode.short}</span>{/if}
    </button>
  {/if}
  <button class="btn go more" class:open aria-haspopup="menu" aria-expanded={open} aria-label="Compile options" title="Compile options" onclick={toggle}>
    <span class="chev"><Icon name="chevron" size={11} /></span>
  </button>
  {#if open}
    <div class="menu" role="menu" aria-label="Compile options" bind:this={menu}>
      <p class="head">Compile mode</p>
      {#each COMPILE_MODES as m (m.id)}
        <button role="menuitemradio" aria-checked={app.settings.compileMode === m.id} class:on={app.settings.compileMode === m.id} onclick={() => choose(m.id)}>
          <span class="dot"></span>
          <span class="text"><strong>{m.name}</strong><small>{m.detail}</small></span>
        </button>
      {/each}
      <hr />
      <label class="mainpick">
        <span class="head">Main document</span>
        <select value={app.mainFile ?? ""} onchange={(e) => app.setMainFile(e.currentTarget.value)} disabled={!app.texFiles.length}>
          {#if !app.texFiles.length}<option value="">No .tex files yet</option>{/if}
          {#each app.texFiles as f (f)}<option value={f}>{f}</option>{/each}
        </select>
      </label>
      <hr />
      <button role="menuitemcheckbox" aria-checked={app.settings.compileOnSave} onclick={() => app.updateSettings({ compileOnSave: !app.settings.compileOnSave })}>
        <span class="box">{app.settings.compileOnSave ? "✓" : ""}</span>
        <span class="text"><strong>Compile when saving</strong><small>Ctrl+S saves and compiles</small></span>
      </button>
      <button role="menuitemcheckbox" aria-checked={app.settings.livePreview} onclick={() => app.updateSettings({ livePreview: !app.settings.livePreview })}>
        <span class="box">{app.settings.livePreview ? "✓" : ""}</span>
        <span class="text"><strong>Live preview</strong><small>The PDF follows while you type, before you save</small></span>
      </button>
      <button role="menuitem" onclick={() => { open = false; app.recompileFromScratch(); }}>
        <Icon name="refresh" />
        <span class="text"><strong>Recompile from scratch</strong><small>Clear build files, for errors that won't go away</small></span>
      </button>
    </div>
  {/if}
</div>

<style>
  .split { position: relative; display: flex; }
  .go { background: #16a34a; color: white; border: 0; }
  .go:hover { background: #15803d; color: white; }
  .main { border-top-right-radius: 0; border-bottom-right-radius: 0; padding: 0 12px; min-width: 40px; justify-content: center; }
  .stop { border: 1px solid var(--rule); color: var(--ink); border-top-right-radius: 0; border-bottom-right-radius: 0; }
  .more { border-top-left-radius: 0; border-bottom-left-radius: 0; padding: 0 7px; margin-left: 1px; }
  .stop { min-width: 40px; }
  .more.open { filter: brightness(0.92); }
  .chev { display: inline-flex; transform: rotate(90deg); }
  .mode { font-size: 11px; font-weight: 600; padding: 1px 6px; border-radius: 999px; background: rgb(255 255 255 / 0.22); margin-left: 2px; }
  .spin { width: 12px; height: 12px; border: 2px solid var(--accent-soft); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .menu {
    position: absolute; right: 0; top: calc(100% + 6px); z-index: 60; width: 330px; padding: 6px;
    background: var(--paper-raised); border: 1px solid var(--rule); border-radius: 10px; box-shadow: 0 16px 40px rgb(0 0 0 / 0.18);
  }
  .head { margin: 4px 8px 4px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-faint); }
  .menu button { width: 100%; display: flex; align-items: flex-start; gap: 10px; padding: 7px 8px; border-radius: 6px; text-align: left; color: var(--ink-soft); }
  .menu button:hover, .menu button:focus-visible { background: var(--paper-sunk); color: var(--ink); outline: none; }
  .menu button :global(svg) { margin-top: 2px; flex: none; }
  .text { display: flex; flex-direction: column; gap: 1px; }
  .text strong { font-weight: 500; color: var(--ink); }
  .text small { font-size: 11.5px; color: var(--ink-faint); }
  .dot { width: 14px; height: 14px; margin-top: 2px; flex: none; border-radius: 50%; border: 1.5px solid var(--rule); }
  .on .dot { border: 4px solid var(--accent); }
  .on strong { color: var(--accent); }
  .box { width: 14px; height: 14px; margin-top: 2px; flex: none; border-radius: 4px; border: 1.5px solid var(--rule); display: grid; place-items: center; font-size: 10px; color: var(--accent); }
  .mainpick { display: flex; flex-direction: column; gap: 6px; padding: 2px 8px 6px; }
  .mainpick .head { margin: 2px 0 0; }
  .mainpick select { width: 100%; height: 30px; padding: 0 8px; border: 1px solid var(--rule); border-radius: 6px; background: var(--paper); color: var(--ink); font: inherit; }
  hr { border: 0; border-top: 1px solid var(--rule); margin: 6px 4px; }
</style>
