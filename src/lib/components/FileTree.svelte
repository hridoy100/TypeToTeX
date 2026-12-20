<script lang="ts">
  import { SvelteSet } from "svelte/reactivity";
  import Icon from "./Icon.svelte";
  import TreeNode from "./TreeNode.svelte";
  import type { Entry } from "../api";
  import { confirmAction, hasBackend, inDesktopApp, pickUploads } from "../api";
  import { onMount } from "svelte";
  import { app } from "../store.svelte";
  import { dirname, isWithin, joinPath, validName } from "../paths";

  const expanded = new SvelteSet<string>();
  let renaming = $state<string | null>(null);
  let menu = $state<{ x: number; y: number; entry: Entry | null } | null>(null);
  let creating = $state<{ dir: string; isDir: boolean } | null>(null);

  let refreshing = $state(false);
  async function refresh() {
    refreshing = true;
    await app.refreshTree();
    setTimeout(() => (refreshing = false), 300);
  }

  // ---- Dropping and dragging -------------------------------------------
  // `dropTarget` is the folder that would receive a drop: a folder path, or ""
  // for the project root. null means nothing is being dragged over the tree.
  let dropTarget = $state<string | null>(null);
  let treeEl: HTMLElement;

  /** Which folder is under this point in the window? */
  function folderAt(x: number, y: number): string | null {
    const el = document.elementFromPoint(x, y);
    if (!el || !treeEl.contains(el)) return null;
    const row = el.closest<HTMLElement>("[data-path]");
    if (!row) return "";
    const path = row.dataset.path!;
    return row.dataset.dir ? path : dirname(path);
  }

  // Files dragged in from Finder / Explorer / a file manager (desktop app only).
  onMount(() => {
    if (!inDesktopApp) return;
    let unlisten: (() => void) | undefined;
    let hoverTimer: ReturnType<typeof setTimeout> | undefined;
    import("@tauri-apps/api/webview").then(({ getCurrentWebview }) =>
      getCurrentWebview()
        .onDragDropEvent((event) => {
          const p = event.payload;
          if (p.type === "leave") return void (dropTarget = null);
          const dpr = window.devicePixelRatio || 1;
          const target = folderAt(p.position.x / dpr, p.position.y / dpr);
          if (p.type === "over" || p.type === "enter") {
            if (target !== dropTarget && target) {
              // Hovering a closed folder opens it, so you can drop deeper.
              clearTimeout(hoverTimer);
              hoverTimer = setTimeout(() => expanded.add(target), 700);
            }
            dropTarget = target;
          } else if (p.type === "drop") {
            dropTarget = null;
            if (target !== null && p.paths.length) {
              if (target) expanded.add(target);
              app.importFiles(p.paths, target);
            }
          }
        })
        .then((u) => (unlisten = u)),
    );
    return () => unlisten?.();
  });

  // Moving files inside the tree, with pointer events (works in every webview).
  let dragging = $state<{ path: string; name: string; x: number; y: number } | null>(null);
  let pressed: { path: string; name: string; x: number; y: number } | null = null;
  let suppressClick = false;

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    const row = (e.target as HTMLElement).closest<HTMLElement>("button[data-path]");
    if (!row) return;
    pressed = { path: row.dataset.path!, name: row.textContent?.trim() ?? "", x: e.clientX, y: e.clientY };
  }

  function onPointerMove(e: PointerEvent) {
    if (!pressed) return;
    if (!dragging && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < 5) return;
    dragging = { ...pressed, name: pressed.path.slice(pressed.path.lastIndexOf("/") + 1), x: e.clientX, y: e.clientY };
    const target = folderAt(e.clientX, e.clientY);
    // Can't drop a folder into itself or its own subfolders.
    dropTarget = target !== null && !isWithin(target, pressed.path) ? target : null;
  }

  async function onPointerUp() {
    const d = dragging, target = dropTarget;
    pressed = null;
    if (!d) return;
    dragging = null;
    dropTarget = null;
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
    if (target !== null && target !== dirname(d.path)) {
      if (target) expanded.add(target);
      await app.moveInto(d.path, target);
    }
  }

  function toggle(path: string) {
    expanded.has(path) ? expanded.delete(path) : expanded.add(path);
  }

  function openMenu(e: MouseEvent, entry: Entry | null) {
    e.preventDefault();
    e.stopPropagation();
    menu = { x: e.clientX, y: e.clientY, entry };
  }

  function startCreate(isDir: boolean, entry: Entry | null = null) {
    const dir = entry ? (entry.isDir ? entry.path : dirname(entry.path)) : "";
    if (dir) expanded.add(dir);
    creating = { dir, isDir };
    menu = null;
  }

  async function finishCreate(name: string | null) {
    const c = creating;
    creating = null;
    if (!c || name === null || !name.trim()) return;
    const problem = validName(name);
    if (problem) return app.notify(problem, "error");
    await app.create(joinPath(c.dir, name.trim()), c.isDir);
  }

  async function finishRename(entry: Entry, name: string | null) {
    if (renaming !== entry.path) return;
    renaming = null;
    if (name === null || name.trim() === entry.name) return;
    const problem = validName(name);
    if (problem) return app.notify(problem, "error");
    await app.rename(entry.path, joinPath(dirname(entry.path), name.trim()));
  }

  /** Copy files or whole folders from the computer into the folder at `entry`. */
  async function upload(folders: boolean, entry: Entry | null = null) {
    menu = null;
    const dir = entry ? (entry.isDir ? entry.path : dirname(entry.path)) : "";
    if (!hasBackend) return app.notify("Uploading works in the desktop app");
    const picked = await pickUploads(folders);
    if (!picked.length) return;
    if (dir) expanded.add(dir);
    await app.importFiles(picked, dir);
  }

  async function remove(entry: Entry) {
    menu = null;
    const what = entry.isDir ? `the folder "${entry.name}" and everything in it` : `"${entry.name}"`;
    if (await confirmAction(`Delete ${what}? This can't be undone.`)) await app.remove(entry.path);
  }

  function createKey(e: KeyboardEvent) {
    const v = (e.currentTarget as HTMLInputElement).value;
    if (e.key === "Enter") finishCreate(v);
    if (e.key === "Escape") finishCreate(null);
  }
</script>

<svelte:window onclick={() => (menu = null)} onpointermove={onPointerMove} onpointerup={onPointerUp} />

<section
  class="tree"
  class:drop-root={dropTarget === ""}
  bind:this={treeEl}
  oncontextmenu={(e) => openMenu(e, null)}
  onpointerdown={onPointerDown}
  onclickcapture={(e) => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }}
  role="tree"
  tabindex="-1"
>
  <header>
    <span class="hint">{dropTarget !== null ? `Drop into ${dropTarget || "the project"}` : ""}</span>
    <div>
      <button class="btn icon" class:spin={refreshing} title="Refresh" onclick={refresh}><Icon name="refresh" /></button>
      <button class="btn icon" title="New file" onclick={() => startCreate(false)}><Icon name="plus" /></button>
      <button class="btn icon" title="New folder" onclick={() => startCreate(true)}><Icon name="folder-plus" /></button>
      <button class="btn icon" title="Upload files" aria-label="Upload files" onclick={() => upload(false)}><Icon name="upload" /></button>
    </div>
  </header>

  {#if creating}
    <div class="creating">
      <Icon name={creating.isDir ? "folder" : "file"} />
      <!-- svelte-ignore a11y_autofocus -->
      <input class="field" autofocus placeholder={creating.isDir ? "folder name" : "file.tex"} onkeydown={createKey} onblur={(e) => finishCreate(e.currentTarget.value)} />
      {#if creating.dir}<span class="in">in {creating.dir}</span>{/if}
    </div>
  {/if}

  <ul>
    {#each app.tree as entry (entry.path)}
      <TreeNode {entry} depth={0} {expanded} {renaming} {dropTarget} onToggle={toggle} onMenu={openMenu} onRenameDone={finishRename} />
    {/each}
  </ul>
</section>

{#if dragging}
  <div class="ghost" style:left="{dragging.x + 12}px" style:top="{dragging.y + 8}px">{dragging.name}</div>
{/if}

{#if menu}
  <div class="menu" style:left="{menu.x}px" style:top="{menu.y}px" role="menu">
    <button onclick={() => startCreate(false, menu!.entry)}><Icon name="plus" /> New file</button>
    <button onclick={() => startCreate(true, menu!.entry)}><Icon name="folder-plus" /> New folder</button>
    <hr />
    <button onclick={() => upload(false, menu!.entry)}><Icon name="upload" /> Upload files…</button>
    <button onclick={() => upload(true, menu!.entry)}><Icon name="upload-folder" /> Upload folder…</button>
    {#if menu.entry}
      {@const entry = menu.entry}
      <hr />
      {#if !entry.isDir && entry.name.endsWith(".tex") && app.mainFile !== entry.path}
        <button onclick={() => { app.setMainFile(entry.path); menu = null; }}><Icon name="play" /> Set as main document</button>
      {/if}
      <button onclick={() => { renaming = entry.path; menu = null; }}><Icon name="edit" /> Rename</button>
      <button class="danger" onclick={() => remove(entry)}><Icon name="trash" /> Delete</button>
    {/if}
  </div>
{/if}

<style>
  .tree { height: 100%; overflow: auto; padding: 4px 8px 24px; user-select: none; }
  .tree.drop-root { box-shadow: inset 0 0 0 2px var(--accent); background: color-mix(in srgb, var(--accent-soft) 40%, transparent); }
  .hint { font-size: 11px; text-transform: none; letter-spacing: 0; color: var(--accent); }
  .spin :global(svg) { animation: spin 0.5s linear; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .ghost {
    position: fixed; z-index: 80; pointer-events: none; padding: 3px 10px; border-radius: 6px;
    background: var(--ink); color: var(--paper); font-size: 12px; box-shadow: 0 6px 16px rgb(0 0 0 / 0.2);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 4px 6px 8px;
    font-size: 11px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ink-faint);
  }
  header div { display: flex; }
  .btn.icon { height: 24px; padding: 0 5px; }
  ul { list-style: none; margin: 0; padding: 0; }
  .creating { display: flex; align-items: center; gap: 6px; padding: 2px 8px 6px; color: var(--ink-soft); flex-wrap: wrap; }
  .creating .field { flex: 1; height: 24px; }
  .in { width: 100%; font-size: 11px; color: var(--ink-faint); padding-left: 22px; }
  .menu {
    position: fixed;
    z-index: 50;
    min-width: 170px;
    padding: 4px;
    background: var(--paper-raised);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.14);
  }
  .menu button { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 8px; border-radius: 5px; color: var(--ink); }
  .menu button:hover { background: var(--paper-sunk); }
  .menu .danger { color: var(--danger); }
  hr { border: 0; border-top: 1px solid var(--rule); margin: 4px 0; }
</style>
