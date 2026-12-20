<script lang="ts">
  import { onMount } from "svelte";
  import CommandBar from "./lib/components/CommandBar.svelte";
  import Rail from "./lib/components/Rail.svelte";
  import CommandPalette, { type Action } from "./lib/components/CommandPalette.svelte";
  import Tabs from "./lib/components/Tabs.svelte";
  import Welcome from "./lib/components/Welcome.svelte";
  import PdfViewer from "./lib/components/PdfViewer.svelte";
  import ProblemsDrawer from "./lib/components/ProblemsDrawer.svelte";
  import Notices from "./lib/components/Notices.svelte";
  import TexSetup from "./lib/components/TexSetup.svelte";
  import NewProject from "./lib/components/NewProject.svelte";
  import SettingsSheet from "./lib/components/SettingsSheet.svelte";
  import GitHubSheet from "./lib/components/GitHubSheet.svelte";
  import Editor from "./lib/editor/Editor.svelte";
  import { app } from "./lib/store.svelte";
  import { inDesktopApp, pickFolder } from "./lib/api";
  import { editorThemes, TYPETOTEX_THEME } from "./lib/editor/themes";

  let railOpen = $state(true);
  let railTab = $state<"files" | "outline">("files");
  let paletteOpen = $state(false);
  let texSetupOpen = $state(false);
  let newProjectOpen = $state(false);
  let settingsOpen = $state(false);
  let githubOpen = $state(false);

  // Offer the setup guide as soon as a compile reports that TeX is missing.
  $effect(() => {
    if (app.texMissing) texSetupOpen = true;
  });

  async function openFolder() {
    const p = await pickFolder();
    if (p) app.openProject(p);
  }

  function actions(): Action[] {
    const list: Action[] = [
      { id: "open", title: "Open project folder", hint: "Ctrl O", run: openFolder },
      { id: "new", title: "New project from a template", run: () => (newProjectOpen = true) },
      { id: "settings", title: "Settings", hint: "Ctrl ,", run: () => (settingsOpen = true) },
      { id: "tex", title: "Check TeX setup", run: () => (texSetupOpen = true) },
      { id: "github", title: app.github.login ? "GitHub: account and repository link" : "Connect GitHub", run: () => (githubOpen = true) },
      ...[{ id: TYPETOTEX_THEME, name: "TypeToTeX" }, ...editorThemes].map((t) => ({
        id: "editor-theme:" + t.id,
        title: `Editor colours: ${t.name}`,
        hint: app.settings.editorTheme === t.id ? "current" : undefined,
        run: () => app.updateSettings({ editorTheme: t.id }),
      })),
      { id: "theme", title: dark ? "Switch to light theme" : "Switch to dark theme", run: toggleTheme },
    ];
    if (app.project) {
      list.unshift(
        { id: "compile", title: "Compile", hint: "Ctrl ↵", run: () => app.compile() },
        { id: "quick-once", title: "Quick compile once (one pass, image placeholders)", hint: "Ctrl ⇧ ↵", run: () => app.compile(true) },
        { id: "full-once", title: "Full compile once (all passes and bibliography)", run: () => app.compile(false) },
        {
          id: "quick-mode",
          title: app.settings.quickCompile ? "Turn off quick compile mode" : "Turn on quick compile mode",
          run: () => app.updateSettings({ quickCompile: !app.settings.quickCompile }),
        },
        { id: "refresh", title: "Refresh files", run: () => app.refreshTree() },
        app.github.link && app.github.login
          ? { id: "gh-sync", title: `Sync with GitHub (${app.github.link.owner}/${app.github.link.repo})`, run: () => app.syncGitHub() }
          : { id: "gh-link", title: "Sync this project with a GitHub repository", run: () => (githubOpen = true) },
        { id: "save", title: "Save", hint: "Ctrl S", run: () => app.saveAndMaybeCompile() },
        { id: "save-all", title: "Save all files", hint: "Ctrl ⇧ S", run: () => app.saveAll() },
        { id: "sync", title: "Show this line in the PDF", hint: "Ctrl Alt J", run: () => app.syncToPdf() },
      );
      list.push(
        { id: "files", title: "Show files", run: () => { railOpen = true; railTab = "files"; } },
        { id: "outline", title: "Show outline", run: () => { railOpen = true; railTab = "outline"; } },
        { id: "rail", title: railOpen ? "Hide side panel" : "Show side panel", hint: "Ctrl \\", run: () => (railOpen = !railOpen) },
        {
          id: "auto",
          title: app.settings.compileOnSave ? "Stop compiling on save" : "Compile on save",
          run: () => app.updateSettings({ compileOnSave: !app.settings.compileOnSave }),
        },
        { id: "wrap", title: app.settings.wordWrap ? "Turn off word wrap" : "Turn on word wrap", run: () => app.updateSettings({ wordWrap: !app.settings.wordWrap }) },
        { id: "bigger", title: "Larger editor text", run: () => app.updateSettings({ editorFontSize: Math.min(24, app.settings.editorFontSize + 1) }) },
        { id: "smaller", title: "Smaller editor text", run: () => app.updateSettings({ editorFontSize: Math.max(10, app.settings.editorFontSize - 1) }) },
        { id: "close", title: "Close project", run: () => app.closeProject() },
      );
      if (app.active?.endsWith(".tex") && app.active !== app.mainFile) {
        const path = app.active;
        list.push({ id: "main", title: `Compile ${path} as the main document`, run: () => app.setMainFile(path) });
      }
    }
    return list;
  }
  let railWidth = $state(240);
  let editorShare = $state(0.5); // fraction of the work area given to the editor
  let workArea: HTMLDivElement | undefined = $state();
  let systemDark = $state(false);

  const dark = $derived(app.settings.theme === "dark" || (app.settings.theme === "system" && systemDark));

  $effect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  });

  onMount(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    systemDark = mq.matches;
    const onChange = (e: MediaQueryListEvent) => (systemDark = e.matches);
    mq.addEventListener("change", onChange);
    app.loadSettings();
    app.refreshGitHub();
    // The backend watches the project folder and reports outside changes.
    let unlisten: (() => void) | undefined;
    if (inDesktopApp) {
      import("@tauri-apps/api/event").then(({ listen }) =>
        listen<string[]>("project-changed", (e) => app.onDiskChange(e.payload)).then((u) => (unlisten = u)),
      );
    }
    return () => {
      mq.removeEventListener("change", onChange);
      unlisten?.();
    };
  });

  function toggleTheme() {
    app.updateSettings({ theme: dark ? "light" : "dark" });
  }

  function dragRail(e: PointerEvent) {
    const startX = e.clientX;
    const start = railWidth;
    track(e, (ev) => (railWidth = Math.min(420, Math.max(160, start + ev.clientX - startX))));
  }

  function dragSplit(e: PointerEvent) {
    const box = workArea!.getBoundingClientRect();
    track(e, (ev) => (editorShare = Math.min(0.8, Math.max(0.2, (ev.clientX - box.left) / box.width))));
  }

  function track(e: PointerEvent, move: (ev: PointerEvent) => void) {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    document.body.style.cursor = "col-resize";
    const up = () => {
      el.removeEventListener("pointermove", move);
      document.body.style.cursor = "";
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up, { once: true });
  }

  async function onKey(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    if (e.key.toLowerCase() === "k" || (e.shiftKey && e.key.toLowerCase() === "p")) {
      e.preventDefault();
      paletteOpen = !paletteOpen;
    } else if (e.key.toLowerCase() === "o") {
      e.preventDefault();
      openFolder();
    } else if (e.key === ",") {
      e.preventDefault();
      settingsOpen = true;
    } else if (e.key === "\\") {
      e.preventDefault();
      railOpen = !railOpen;
    } else if (e.key.toLowerCase() === "s") {
      e.preventDefault();
      e.shiftKey ? app.saveAll() : app.saveAndMaybeCompile();
    } else if (e.key === "Enter") {
      e.preventDefault();
      app.compile(e.shiftKey ? true : undefined);
    }
  }

  function beforeUnload(e: BeforeUnloadEvent) {
    if (app.anyDirty) e.preventDefault();
  }
</script>

<svelte:window onkeydown={onKey} onbeforeunload={beforeUnload} />

<div class="shell">
  <CommandBar {dark} onToggleTheme={toggleTheme} onToggleRail={() => (railOpen = !railOpen)} onPalette={() => (paletteOpen = true)} onSettings={() => (settingsOpen = true)} onGitHub={() => (githubOpen = true)} />

  {#if app.project}
    <div class="body">
      {#if railOpen}
        <nav class="rail" style:width="{railWidth}px"><Rail bind:tab={railTab} /></nav>
        <div class="handle" role="separator" aria-orientation="vertical" onpointerdown={dragRail}></div>
      {/if}
      <div class="work" bind:this={workArea}>
        <section class="editor-col" style:flex-basis="{editorShare * 100}%">
          <Tabs />
          <div class="editor-host">
            <Editor />
            {#if !app.active}<p class="empty">Pick a file on the left to start writing.</p>{/if}
          </div>
          <ProblemsDrawer />
        </section>
        <div class="handle" role="separator" aria-orientation="vertical" onpointerdown={dragSplit}></div>
        <section class="preview-col"><PdfViewer /></section>
      </div>
    </div>
  {:else}
    <div class="body"><Welcome onNew={() => (newProjectOpen = true)} onTexSetup={() => (texSetupOpen = true)} /></div>
  {/if}
</div>

<Notices />
<CommandPalette bind:open={paletteOpen} {actions} />
<TexSetup bind:open={texSetupOpen} />
<NewProject bind:open={newProjectOpen} />
<GitHubSheet bind:open={githubOpen} />
<SettingsSheet bind:open={settingsOpen} onTexSetup={() => (texSetupOpen = true)} />

<style>
  .shell { height: 100%; display: flex; flex-direction: column; }
  .body { flex: 1; display: flex; min-height: 0; }
  .body > :global(.welcome) { flex: 1; }
  .rail { flex: none; background: var(--paper); border-right: 1px solid var(--rule); min-width: 0; }
  .work { flex: 1; display: flex; min-width: 0; }
  .editor-col { display: flex; flex-direction: column; min-width: 0; flex-grow: 0; flex-shrink: 0; }
  .editor-host { flex: 1; min-height: 0; position: relative; background: var(--paper-raised); }
  .empty { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; color: var(--ink-faint); font: 15px var(--font-display); }
  .preview-col { flex: 1; min-width: 0; border-left: 1px solid var(--rule); }
  .handle { width: 5px; margin: 0 -2px; z-index: 5; cursor: col-resize; flex: none; }
  .handle:hover { background: var(--accent-soft); }
</style>
