<script lang="ts">
  import Icon from "./Icon.svelte";
  import { app } from "../store.svelte";
  import { pickFolder } from "../api";
  import { LAYOUTS, type Layout } from "../layout";

  let { dark, onToggleTheme, onToggleRail, onPalette, onSettings, onGitHub, layout, onLayout }: { layout: Layout; onLayout: (l: Layout) => void; dark: boolean; onToggleTheme: () => void; onToggleRail: () => void; onPalette: () => void; onSettings: () => void; onGitHub: () => void } = $props();

  async function openFolder() {
    const path = await pickFolder();
    if (path) await app.openProject(path);
  }
</script>

<header class="bar">
  <div class="left">
    <span class="mark" aria-label="TypeToTeX">T<sub>T</sub></span>
    {#if app.project}
      <button class="btn" title="Toggle file panel (Ctrl+\)" onclick={onToggleRail}><Icon name="files" /></button>
      <button class="crumb" title={app.project.root} onclick={() => app.closeProject()}>
        <span class="proj">{app.project.name}</span>
        {#if app.active}<span class="sep">/</span><span class="file">{app.active}</span>{/if}
        {#if app.active && app.isDirty(app.active)}<span class="unsaved">edited</span>{/if}
      </button>
    {/if}
  </div>

  {#if app.project}
    <button class="search" onclick={onPalette}><span>Search commands and files</span><kbd>Ctrl K</kbd></button>
  {/if}

  <div class="right">
    {#if app.project}
      <button class="btn" onclick={openFolder}><Icon name="folder" /> Open</button>
      {#if app.github.link && app.github.login}
        <button
          class="btn"
          title="Sync with {app.github.link.owner}/{app.github.link.repo} ({app.github.link.branch}). Right-click for GitHub options."
          disabled={app.syncing}
          onclick={() => app.syncGitHub()}
          oncontextmenu={(e) => { e.preventDefault(); onGitHub(); }}
        >{#if app.syncing}<span class="spin"></span>{:else}<Icon name="sync" />{/if} Sync</button>
      {:else}
        <button class="btn" title="Connect this project to GitHub" onclick={onGitHub}><Icon name="sync" /> GitHub</button>
      {/if}
      <button
        class="btn quick"
        class:on={app.settings.quickCompile}
        title={app.settings.quickCompile
          ? "Quick compile is on: one pass, images as placeholders. Click for full compiles."
          : "Quick compile: one pass, images as placeholders. Faster on big documents. (Ctrl+Shift+Enter runs it once)"}
        aria-pressed={app.settings.quickCompile}
        onclick={() => app.updateSettings({ quickCompile: !app.settings.quickCompile })}
      ><Icon name="bolt" /> Quick</button>
      {#if app.building}
        <button class="btn stop" onclick={() => app.cancelCompile()}><span class="spin"></span> Stop</button>
      {:else}
        <button class="btn primary" title={app.mainFile ? `Compile ${app.mainFile}` : "Compile"} onclick={() => app.compile()}>
          <Icon name="play" /> Compile <kbd>Ctrl ↵</kbd>
        </button>
      {/if}
    {/if}
    {#if app.project}
      <div class="layouts" role="radiogroup" aria-label="Layout">
        {#each LAYOUTS as l (l.id)}
          <button role="radio" aria-checked={layout === l.id} class:on={layout === l.id} title="{l.name} (Ctrl+Alt+{l.key})" aria-label={l.name} onclick={() => onLayout(l.id)}>
            <Icon name={l.icon} />
          </button>
        {/each}
      </div>
    {/if}
    <button class="btn" title="Switch theme" onclick={onToggleTheme}><Icon name={dark ? "sun" : "moon"} /></button>
    <button class="btn" title="Settings (Ctrl+,)" onclick={onSettings}><Icon name="gear" /></button>
  </div>
</header>

<style>
  .bar {
    height: var(--bar-h);
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 10px;
    border-bottom: 1px solid var(--rule);
    background: var(--paper);
    -webkit-app-region: drag;
  }
  .bar button { -webkit-app-region: no-drag; }
  .left { flex: 1 1 auto; }
  .right { flex: 1 0 auto; justify-content: flex-end; }
  .search {
    -webkit-app-region: no-drag;
    display: flex; align-items: center; justify-content: space-between; gap: 16px;
    flex: 0 1 360px; min-width: 120px; height: 28px; margin: 0 12px; padding: 0 6px 0 12px;
    border: 1px solid var(--rule); border-radius: 7px; background: var(--paper-raised); color: var(--ink-faint);
  }
  .search span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .search:hover { border-color: var(--ink-faint); }
  .left, .right { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .mark {
    font: 700 17px/1 var(--font-display);
    letter-spacing: -0.04em;
    padding: 0 8px 0 4px;
    color: var(--ink);
  }
  .mark sub { color: var(--accent); font-size: 12px; vertical-align: -3px; margin-left: -1px; }
  .crumb { display: flex; align-items: baseline; gap: 6px; min-width: 0; padding: 4px 8px; border-radius: 6px; }
  .crumb:hover { background: var(--paper-sunk); }
  .proj { font: 600 14px var(--font-display); white-space: nowrap; }
  .sep { color: var(--ink-faint); }
  .file { color: var(--ink-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .unsaved { font-size: 11px; color: var(--accent); }
  .btn.primary kbd { color: rgb(255 255 255 / 0.75); border-color: rgb(255 255 255 / 0.3); }
  .btn.quick.on { color: var(--accent); background: var(--accent-soft); }
  .layouts { display: flex; border: 1px solid var(--rule); border-radius: 7px; overflow: hidden; margin: 0 2px; }
  .layouts button { display: grid; place-items: center; width: 28px; height: 26px; color: var(--ink-faint); }
  .layouts button + button { border-left: 1px solid var(--rule); }
  .layouts button:hover { color: var(--ink); background: var(--paper-sunk); }
  .layouts button.on { color: var(--accent); background: var(--accent-soft); }
  .btn.stop { border: 1px solid var(--rule); color: var(--ink); }
  .spin { width: 12px; height: 12px; border: 2px solid var(--accent-soft); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
