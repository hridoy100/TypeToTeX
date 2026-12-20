<script lang="ts">
  import Icon from "./Icon.svelte";
  import { app } from "../store.svelte";
  import { fileManagerName, pickFolder, revealInFolder } from "../api";
  import type { Layout } from "../layout";
  import LayoutMenu from "./LayoutMenu.svelte";
  import CompileButton from "./CompileButton.svelte";

  let { dark, onToggleTheme, onPalette, onSettings, onGitHub, layout, onLayout }: { layout: Layout; onLayout: (l: Layout) => void; dark: boolean; onToggleTheme: () => void; onPalette: () => void; onSettings: () => void; onGitHub: () => void } = $props();

  async function openFolder() {
    const path = await pickFolder();
    if (path) await app.openProject(path);
  }

  // The project name opens a menu; it no longer closes the project on a plain click.
  let projectMenu = $state(false);
  let menuLeft = $state(0);
  const recent = $derived(app.settings.recentProjects.filter((p) => p !== app.project?.root).slice(0, 5));
  const folderName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

  function run(action: () => unknown) {
    projectMenu = false;
    action();
  }

  async function copyPath() {
    await navigator.clipboard.writeText(app.project!.root);
    app.notify("Copied the project path");
  }
</script>

<svelte:window onclick={() => (projectMenu = false)} onkeydown={(e) => e.key === "Escape" && (projectMenu = false)} />

{#if projectMenu && app.project}
  <div class="pmenu" role="menu" style:left="{menuLeft}px">
    <div class="path" title={app.project.root}>{app.project.root}</div>
    <button role="menuitem" onclick={() => run(() => revealInFolder(app.project!.root))}><Icon name="folder-open" /> Show in {fileManagerName}</button>
    <button role="menuitem" onclick={() => run(copyPath)}><Icon name="copy" /> Copy path</button>
    {#if recent.length}
      <hr />
      <div class="label">Recent projects</div>
      {#each recent as p (p)}
        <button role="menuitem" title={p} onclick={() => run(() => app.openProject(p))}><Icon name="folder" /> {folderName(p)}</button>
      {/each}
    {/if}
    <hr />
    <button role="menuitem" onclick={() => run(openFolder)}><Icon name="folder" /> Open another folder…</button>
    <button role="menuitem" onclick={() => run(() => app.closeProject())}><Icon name="back" /> Close project</button>
  </div>
{/if}

<header class="bar">
  <div class="left">
    <span class="mark" aria-label="TypeToTeX">T<sub>T</sub></span>
    {#if app.project}
      <button class="crumb" title={app.project.root} aria-haspopup="menu" aria-expanded={projectMenu}
        onclick={(e) => { e.stopPropagation(); menuLeft = e.currentTarget.getBoundingClientRect().left; projectMenu = !projectMenu; }}>
        <span class="proj">{app.project.name}</span><span class="caret"><Icon name="chevron" size={12} /></span>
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
      <LayoutMenu {layout} {onLayout} />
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
      <CompileButton />
    {/if}
    <button class="btn" title="Switch theme" onclick={onToggleTheme}><Icon name={dark ? "sun" : "moon"} /></button>
    {#if !app.project}
      <!-- With a project open, Settings lives in the activity bar on the left. -->
      <button class="btn" title="Settings (Ctrl+,)" aria-label="Settings" onclick={onSettings}><Icon name="gear" /></button>
    {/if}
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
  .caret { display: inline-flex; transform: rotate(90deg); color: var(--ink-faint); align-self: center; margin-left: -2px; }
  .pmenu {
    position: fixed; top: calc(var(--bar-h) - 4px); z-index: 50; min-width: 240px; max-width: 360px;
    padding: 6px; border: 1px solid var(--rule); border-radius: 9px; background: var(--paper-raised);
    box-shadow: 0 10px 30px rgb(0 0 0 / 0.14);
  }
  .pmenu button { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 8px; border-radius: 5px; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pmenu button:hover { background: var(--paper-sunk); }
  .pmenu .path { padding: 4px 8px 6px; font-size: 12px; color: var(--ink-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pmenu .label { padding: 4px 8px 2px; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-faint); }
  .pmenu hr { border: 0; border-top: 1px solid var(--rule); margin: 5px 2px; }
  .sep { color: var(--ink-faint); }
  .file { color: var(--ink-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .unsaved { font-size: 11px; color: var(--accent); }
  .spin { width: 12px; height: 12px; border: 2px solid var(--accent-soft); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
