<script lang="ts">
  import Icon from "./Icon.svelte";
  import { app } from "../store.svelte";
  import { pickFolder } from "../api";

  let { onNew, onJoin, onTexSetup }: { onJoin: () => void; onNew: () => void; onTexSetup: () => void } = $props();

  async function openFolder() {
    const path = await pickFolder();
    if (path) await app.openProject(path);
  }
  const shortName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
</script>

<main class="welcome">
  <div class="card">
    <h1>TypeTo<span>TeX</span></h1>
    <p class="lede">Write LaTeX. See it typeset. Everything stays on your computer.</p>

    <div class="cta">
      <button class="btn primary big" onclick={openFolder}><Icon name="folder-open" /> Open a project folder</button>
      <button class="btn big outline" onclick={onNew}><Icon name="sparkle" /> New from template</button>
      <button class="btn big outline" onclick={onJoin}><Icon name="share" /> Shared project</button>
    </div>

    {#if app.settings.recentProjects.length}
      <h2>Recent</h2>
      <ul>
        {#each app.settings.recentProjects as path (path)}
          <li>
            <button onclick={() => app.openProject(path)}>
              <Icon name="folder" />
              <span class="name">{shortName(path)}</span>
              <span class="path">{path}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}

    <footer><button class="link" onclick={onTexSetup}>Check TeX setup</button> · <kbd>Ctrl O</kbd> open folder · <kbd>Ctrl S</kbd> save · <kbd>Ctrl B</kbd> <kbd>Ctrl I</kbd> <kbd>Ctrl M</kbd> bold, italic, math</footer>
  </div>
</main>

<style>
  .welcome {
    height: 100%;
    display: grid;
    place-items: center;
    background:
      radial-gradient(circle at 20% 10%, var(--accent-soft), transparent 40%),
      var(--paper);
  }
  .card { width: min(560px, 90vw); }
  h1 { font: 600 52px/1 var(--font-display); letter-spacing: -0.03em; margin: 0 0 12px; }
  h1 span { color: var(--accent); }
  .lede { font: 18px/1.5 var(--font-display); color: var(--ink-soft); margin: 0 0 28px; }
  .cta { display: flex; flex-wrap: wrap; gap: 10px; }
  .outline { border: 1px solid var(--rule); color: var(--ink); }
  .link { color: var(--accent); }
  .big { height: 40px; padding: 0 16px; font-size: 14px; }
  h2 { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-faint); margin: 36px 0 8px; font-weight: 500; }
  ul { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--rule); }
  li button {
    display: flex; align-items: center; gap: 10px; width: 100%;
    padding: 10px 6px; border-bottom: 1px solid var(--rule); text-align: left;
  }
  li button:hover { background: var(--paper-sunk); }
  .name { font-weight: 600; }
  .path { flex: 1; color: var(--ink-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: right; font-size: 12px; }
  footer { margin-top: 32px; color: var(--ink-faint); font-size: 12px; }
</style>
