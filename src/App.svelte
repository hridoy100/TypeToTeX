<script lang="ts">
  import { onMount, untrack } from "svelte";
  import CommandBar from "./lib/components/CommandBar.svelte";
  import Rail from "./lib/components/Rail.svelte";
  import Icon from "./lib/components/Icon.svelte";
  import UpdateBanner from "./lib/components/UpdateBanner.svelte";
  import { updater } from "./lib/updater.svelte";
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
  import ShareSheet from "./lib/components/ShareSheet.svelte";
  import JoinSheet from "./lib/components/JoinSheet.svelte";
  import ConflictSheet from "./lib/components/ConflictSheet.svelte";
  import HistorySheet from "./lib/history/HistorySheet.svelte";
  import { suggest } from "./lib/suggest/suggest.svelte";
  import PictureSheet from "./lib/components/PictureSheet.svelte";
  import WritingSheet from "./lib/components/WritingSheet.svelte";
  import DrawSheet from "./lib/components/DrawSheet.svelte";
  import SuggestionsChip from "./lib/components/SuggestionsChip.svelte";
  import { pictures } from "./lib/pictures/pictures.svelte";
  import { reader } from "./lib/voice/reader.svelte";
  import ReadingBar from "./lib/components/ReadingBar.svelte";
  import { chat, withCare } from "./lib/chat/chat.svelte";
  import { writing } from "./lib/writing/writing.svelte";
  import { draw } from "./lib/draw/draw.svelte";
  import { aiOn } from "./lib/ai/on";
  import { assistant } from "./lib/ai/assistant.svelte";
  import { releaseModels } from "./lib/ai/models";
  import { suggestions } from "./lib/ai/suggestions.svelte";
  import { collab } from "./lib/collab.svelte";
  import Editor from "./lib/editor/Editor.svelte";
  import FileViewer from "./lib/components/FileViewer.svelte";
  import { viewKind } from "./lib/paths";
  import { app } from "./lib/store.svelte";
  import { inDesktopApp, inExtension, onProjectChanged, pickFolder } from "./lib/api";
  import { helper, helperMessage } from "./lib/native";

  // In the Chrome extension: whether the helper (the TypeToTeX app) answered.
  let helperError = $state<string | null>(null);
  helper.onChange = () => (helperError = helper.error && helperMessage(helper.error));
  import { editorThemes, TYPETOTEX_THEME } from "./lib/editor/themes";
  import { LAYOUTS, layoutName, nudge, splitAt, type Layout } from "./lib/layout";
  import { COMPILE_MODES } from "./lib/compileModes";
  import { live } from "./lib/live.svelte";

  // The side panel's open state and width are remembered between launches.
  let railOpen = $state(localStorage.getItem("typetotex.rail") !== "closed");
  $effect(() => localStorage.setItem("typetotex.rail", railOpen ? "open" : "closed"));
  let railTab = $state<"files" | "outline" | "review" | "chat">("files");
  let paletteOpen = $state(false);
  let texSetupOpen = $state(false);
  let newProjectOpen = $state(false);
  let settingsOpen = $state(false);
  $effect(() => {
    if (app.settingsAsk) settingsOpen = true;
  });
  let githubOpen = $state(false);
  let shareOpen = $state(false);
  let joinOpen = $state(false);
  let conflictsOpen = $state(false);
  const toReview = $derived(collab.openThreads.length + suggest.count);
  let historyOpen = $state(false);

  // Background sync, presence and comments follow the project, its link and the account.
  const collabKey = $derived.by(() => {
    const { link, login } = app.github;
    return app.project && link && login ? [app.project.root, link.owner, link.repo, link.branch, link.auto, login, app.settings.liveEditing].join("\n") : "";
  });
  $effect(() => {
    void collabKey;
    untrack(() => collab.start());
    return () => untrack(() => collab.leave());
  });
  // Commenting, or picking a comment or a suggestion in the editor, brings up the Review panel.
  $effect(() => {
    if (collab.showPanel || suggest.showPanel) { railOpen = true; railTab = "review"; }
  });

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
      { id: "join", title: "Open a shared project", run: () => (joinOpen = true) },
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
        { id: "draft-once", title: "Draft compile once (one pass, images as boxes)", hint: "Ctrl ⇧ ↵", run: () => app.compile("draft") },
        { id: "fast-once", title: "Fast compile once (one pass, with images)", run: () => app.compile("fast") },
        { id: "part-once", title: "Compile the current file only", run: () => app.compile("part") },
        { id: "scratch", title: "Recompile from scratch (clear build files)", run: () => app.recompileFromScratch() },
        { id: "full-once", title: "Full compile once (all passes and bibliography)", run: () => app.compile("full") },
        ...COMPILE_MODES.map((m) => ({
          id: "mode:" + m.id,
          title: `Compile mode: ${m.name}`,
          hint: app.settings.compileMode === m.id ? "current" : undefined,
          run: () => app.updateSettings({ compileMode: m.id }),
        })),
        { id: "refresh", title: "Refresh files", run: () => app.refreshTree() },
        app.github.link && app.github.login
          ? { id: "gh-sync", title: `Sync with GitHub (${app.github.link.owner}/${app.github.link.repo})`, run: () => collab.syncNow() }
          : { id: "gh-link", title: "Sync this project with a GitHub repository", run: () => (githubOpen = true) },
        { id: "history", title: "History: who changed what, and earlier versions", run: () => (historyOpen = true) },
        ...(app.canEdit ? [{ id: "reviewing", title: suggest.reviewing ? "Stop suggesting: edit the text directly" : "Suggest changes instead of editing (track changes)", hint: "Ctrl ⇧ A", run: () => suggest.setReviewing(!suggest.reviewing) }] : []),
        { id: "share", title: "Share: invite people and set what they can do", run: () => (shareOpen = true) },
        ...(app.conflicts.length ? [{ id: "conflicts", title: "Choose what to keep in conflicting files", run: () => (conflictsOpen = true) }] : []),
        { id: "save", title: "Save", hint: "Ctrl S", run: () => app.saveAndMaybeCompile() },
        { id: "save-all", title: "Save all files", hint: "Ctrl ⇧ S", run: () => app.saveAll() },
        { id: "sync", title: "Show this line in the PDF", hint: "Ctrl Alt J", run: () => app.syncToPdf() },
      );
      list.push(
        { id: "read", title: reader.phase === "reading" ? "Pause reading aloud" : reader.phase === "paused" ? "Go on reading aloud" : "Read aloud from the cursor, or the selection", hint: "Ctrl Alt R", run: () => reader.toggle() },
        { id: "read-all", title: "Read the paper aloud from the beginning", run: () => void reader.paper("start") },
        ...(reader.active ? [{ id: "read-stop", title: "Stop reading aloud", hint: "Esc", run: () => reader.stop() }] : []),
        { id: "files", title: "Show files", run: () => { railOpen = true; railTab = "files"; } },
        { id: "outline", title: "Show outline", run: () => { railOpen = true; railTab = "outline"; } },
        { id: "review", title: "Show review comments", run: () => { railOpen = true; railTab = "review"; } },
        ...(aiOn() ? [
          { id: "chat", title: "Chat with the AI about the document", hint: "Ctrl ⇧ E", run: () => chat.open() },
          { id: "ask-project", title: "Ask about the whole project", run: () => chat.open("project") },
          { id: "ask-figure", title: "Ask about a figure (for screen readers too)", hint: "Ctrl ⇧ F", run: () => void chat.openFigure() },
        ] : []),
        ...LAYOUTS.map((l) => ({
          id: "layout:" + l.id,
          title: `Layout: ${layoutName(l.id, swapped)}`,
          hint: layout === l.id ? "current" : `Ctrl Alt ${l.key}`,
          run: () => setLayout(l.id),
        })),
        { id: "swap", title: swapped ? "Put the editor first (left or top)" : "Swap editor and PDF (PDF left or top)", hint: "Ctrl Alt 0", run: () => app.updateSettings({ swapPanes: !swapped }) },
        { id: "rail", title: railOpen ? "Hide side panel" : "Show side panel", hint: "Ctrl \\", run: () => (railOpen = !railOpen) },
        { id: "update", title: "Check for updates", run: () => updater.check() },
        {
          id: "auto",
          title: app.settings.compileOnSave ? "Stop compiling on save" : "Compile on save",
          run: () => app.updateSettings({ compileOnSave: !app.settings.compileOnSave }),
        },
        {
          id: "live",
          title: app.settings.livePreview ? "Turn off live preview" : "Turn on live preview (the PDF follows while you type)",
          run: () => app.updateSettings({ livePreview: !app.settings.livePreview }),
        },
        { id: "wrap", title: app.settings.wordWrap ? "Turn off word wrap" : "Turn on word wrap", run: () => app.updateSettings({ wordWrap: !app.settings.wordWrap }) },
        { id: "bigger", title: "Larger editor text", run: () => app.updateSettings({ editorFontSize: Math.min(24, app.settings.editorFontSize + 1) }) },
        { id: "smaller", title: "Smaller editor text", run: () => app.updateSettings({ editorFontSize: Math.max(10, app.settings.editorFontSize - 1) }) },
        { id: "close", title: "Close project", run: () => app.closeProject() },
      );
      if (app.active?.endsWith(".tex") && app.canEdit) {
        const path = app.active;
        if (aiOn()) list.push({ id: "writing", title: "Improve writing: fix grammar, make clearer or shorten", hint: "Ctrl ⇧ G", run: () => writing.open(path) });
        if (aiOn()) list.push({ id: "draw", title: "Draw a figure: a diagram or chart from a description", hint: "Ctrl ⇧ D", run: () => draw.open(path) });
        list.push({ id: "picture", title: aiOn() ? "Table or formula from a picture" : "Insert a picture", run: () => pictures.open(path) });
      }
      if (app.active?.endsWith(".tex") && app.active !== app.mainFile) {
        const path = app.active;
        list.push({ id: "main", title: `Set ${path} as the main document`, run: () => app.setMainFile(path) });
      }
    }
    return list;
  }
  let railWidth = $state(Math.min(420, Math.max(160, Number(localStorage.getItem("typetotex.railWidth")) || 240)));
  $effect(() => localStorage.setItem("typetotex.railWidth", String(railWidth)));

  // The chat has sentences and code to show, so it keeps a wider size of its own.
  let chatWidth = $state(Math.min(620, Math.max(240, Number(localStorage.getItem("typetotex.chatWidth")) || 340)));
  $effect(() => localStorage.setItem("typetotex.chatWidth", String(chatWidth)));
  // Turning the AI features off stops what they're doing and frees the memory models take.
  $effect(() => {
    if (aiOn()) return;
    untrack(() => {
      if (railTab === "chat") railTab = "files";
      chat.run.stop();
      suggestions.setup.stop();
      writing.close();
      draw.close();
      assistant.clear();
      void releaseModels();
    });
  });
  let chatAsks = 0;
  $effect(() => {
    if (chat.asks === chatAsks) return;
    chatAsks = chat.asks;
    railOpen = true;
    railTab = "chat";
  });
  // Read each new answer aloud, for those who asked for it in Settings, whatever panel is open.
  $effect(() => {
    if (!chat.announced) return;
    untrack(() => {
      const last = chat.messages.at(-1);
      if (app.settings.readAnswers && last?.role === "assistant") void reader.answer(withCare(last));
    });
  });
  $effect(() => {
    const path = app.project?.root ?? "";
    untrack(() => {
      chat.watch(path);
      reader.stop();
    });
  });

  /** Activity bar: a second click on the open panel's icon closes the panel. */
  function showPanel(tab: "files" | "outline" | "review" | "chat") {
    if (railOpen && railTab === tab) railOpen = false;
    else { railOpen = true; railTab = tab; }
  }
  // While dragging, the divider moves locally; the setting is saved on release.
  let dragShare = $state<number | null>(null);
  const layout = $derived(app.settings.layout);
  const swapped = $derived(app.settings.swapPanes);
  const editorShare = $derived(dragShare ?? app.settings.split);

  function setLayout(l: Layout) {
    app.updateSettings({ layout: l });
  }

  // Double-clicking the PDF in the PDF-only layout opens the editor beside it at that line.
  let lastReveal = 0;
  $effect(() => {
    const r = app.reveal;
    if (!r || r.seq === lastReveal) return;
    lastReveal = r.seq;
    if (untrack(() => app.settings.layout) === "pdf") setLayout("side");
  });
  let workArea: HTMLDivElement | undefined = $state();
  let systemDark = $state(false);

  const dark = $derived(app.settings.theme === "dark" || (app.settings.theme === "system" && systemDark));

  $effect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : app.settings.theme === "light" ? "light" : "white";
  });

  onMount(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    systemDark = mq.matches;
    const onChange = (e: MediaQueryListEvent) => (systemDark = e.matches);
    mq.addEventListener("change", onChange);
    app.loadSettings();
    app.refreshGitHub();
    // The backend watches the project folder and reports outside changes.
    const unlisten = onProjectChanged((paths) => app.onDiskChange(paths));
    // Back online, or back at this window: catch up right away.
    const catchUp = () => { if (!document.hidden) collab.catchUp(); };
    window.addEventListener("online", catchUp);
    document.addEventListener("visibilitychange", catchUp);
    return () => {
      window.removeEventListener("online", catchUp);
      document.removeEventListener("visibilitychange", catchUp);
      mq.removeEventListener("change", onChange);
      unlisten();
    };
  });

  app.onTyped = () => live.typed();
  app.onStale = () => live.refresh();
  $effect(() => {
    void [app.project, app.mainFile, app.engine, app.settings.livePreview];
    untrack(() => live.restart());
  });

  // The moon/sun button goes back to whichever light theme (White or Paper) was used last.
  $effect(() => {
    const t = app.settings.theme;
    if (t === "white" || t === "light") localStorage.setItem("typetotex.lightTheme", t);
  });
  function toggleTheme() {
    const light = localStorage.getItem("typetotex.lightTheme") === "light" ? "light" : "white";
    app.updateSettings({ theme: dark ? light : "dark" });
  }

  function dragRail(e: PointerEvent) {
    const startX = e.clientX;
    const chatting = railTab === "chat";
    const start = chatting ? chatWidth : railWidth;
    track(e, (ev) => {
      const width = start + ev.clientX - startX;
      if (chatting) chatWidth = Math.min(620, Math.max(240, width));
      else railWidth = Math.min(420, Math.max(160, width));
    });
  }

  function dragSplit(e: PointerEvent) {
    const box = workArea!.getBoundingClientRect();
    dragShare = app.settings.split;
    track(
      e,
      (ev) => (dragShare = splitAt(layout, box, ev.clientX, ev.clientY, swapped)),
      layout === "stacked" ? "row-resize" : "col-resize",
      () => {
        if (dragShare !== null) app.updateSettings({ split: dragShare });
        dragShare = null;
      },
    );
  }

  function splitKey(e: KeyboardEvent) {
    const next = nudge(layout, app.settings.split, e.key, e.shiftKey, swapped);
    if (next === null) return;
    e.preventDefault();
    app.updateSettings({ split: next });
  }

  function track(e: PointerEvent, move: (ev: PointerEvent) => void, cursor = "col-resize", done?: () => void) {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    document.body.style.cursor = cursor;
    document.body.classList.add("dragging");
    const up = () => {
      el.removeEventListener("pointermove", move);
      document.body.style.cursor = "";
      document.body.classList.remove("dragging");
      done?.();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up, { once: true });
  }

  async function onKey(e: KeyboardEvent) {
    if (e.defaultPrevented) return; // the editor already handled it (Ctrl+S, Ctrl+Enter)
    // Not while a dialog is open, which closes with Esc itself.
    if (e.key === "Escape" && reader.active && !document.querySelector('[role="dialog"]')) {
      e.preventDefault();
      return reader.stop();
    }
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    // Ctrl+Alt+1..4 (Cmd+Option on a Mac) switch layouts. e.code, since Option changes e.key.
    if (e.altKey && e.code === "KeyR" && app.project) {
      e.preventDefault();
      return reader.toggle();
    }
    if (e.altKey && e.code === "Digit0" && app.project) {
      e.preventDefault();
      app.updateSettings({ swapPanes: !app.settings.swapPanes });
      return;
    }
    const digit = e.altKey && /^Digit[1-4]$/.test(e.code) ? e.code.slice(5) : null;
    if (digit && app.project) {
      e.preventDefault();
      setLayout(LAYOUTS.find((l) => l.key === digit)!.id);
      return;
    }
    if (e.key.toLowerCase() === "k" || (e.shiftKey && e.key.toLowerCase() === "p")) {
      e.preventDefault();
      paletteOpen = !paletteOpen;
    } else if (aiOn() && e.shiftKey && e.key.toLowerCase() === "e" && app.project) {
      e.preventDefault();
      chat.open();
    } else if (aiOn() && e.shiftKey && e.key.toLowerCase() === "f" && app.project) {
      e.preventDefault();
      void chat.openFigure();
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
      app.compile(e.shiftKey ? "draft" : undefined);
    }
  }

  function beforeUnload(e: BeforeUnloadEvent) {
    if (app.anyDirty) e.preventDefault();
  }
</script>

<svelte:window onkeydown={onKey} onbeforeunload={beforeUnload} />

<div class="shell">
  {#if inExtension && helperError}
    <div class="helper-banner" role="alert">
      <span><strong>TypeToTeX needs its app to compile and open files.</strong> {helperError}</span>
      <button class="btn" onclick={() => location.reload()}>Reload</button>
      <button class="btn" onclick={() => window.open("https://github.com/hridoy100/TypeToTeX#chrome-extension", "_blank", "noopener")}>How to set up</button>
    </div>
  {/if}
  <CommandBar {dark} {layout} onLayout={setLayout} onToggleTheme={toggleTheme} onPalette={() => (paletteOpen = true)} onSettings={() => (settingsOpen = true)} onGitHub={() => (githubOpen = true)} onShare={() => (shareOpen = true)} onConflicts={() => (conflictsOpen = true)} onHistory={() => (historyOpen = true)} />

  {#if app.project}
    <div class="body">
      <nav class="activity" aria-label="Side panel">
        <button class="act" aria-label={railOpen ? "Hide side panel" : "Show side panel"} title="{railOpen ? 'Hide' : 'Show'} side panel (Ctrl+\)" onclick={() => (railOpen = !railOpen)}><Icon name="menu" size={18} /></button>
        <button class="act" class:on={railOpen && railTab === "files"} aria-label="Files" title="Files" aria-pressed={railOpen && railTab === "files"} onclick={() => showPanel("files")}><Icon name="files" size={18} /></button>
        <button class="act" class:on={railOpen && railTab === "outline"} aria-label="Outline" title="Outline" aria-pressed={railOpen && railTab === "outline"} onclick={() => showPanel("outline")}><Icon name="outline" size={18} /></button>
        <button class="act" class:on={railOpen && railTab === "review"} aria-label="Review" title="Review: suggested changes and comments" aria-pressed={railOpen && railTab === "review"} onclick={() => showPanel("review")}><Icon name="comment" size={18} />{#if toReview}<span class="count">{toReview > 99 ? "99+" : toReview}</span>{/if}</button>
        {#if aiOn()}<button class="act" class:on={railOpen && railTab === "chat"} aria-label="Chat" title="Chat with the AI (Ctrl+Shift+E)" aria-pressed={railOpen && railTab === "chat"} onclick={() => (railOpen && railTab === "chat" ? showPanel("chat") : chat.open())}><Icon name="sparkle" size={18} /></button>{/if}
        <button class="act" class:on={reader.active} aria-label={reader.phase === "reading" ? "Pause reading aloud" : reader.phase === "paused" ? "Go on reading aloud" : "Read aloud"} title="Read aloud from the cursor, or the selection (Ctrl+Alt+R)" onclick={() => reader.toggle()}><Icon name="speaker" size={18} /></button>
        <button class="act" aria-label="Search" title="Search commands and files (Ctrl+K)" onclick={() => (paletteOpen = true)}><Icon name="search" size={18} /></button>
        <span class="grow"></span>
        {#if inDesktopApp}
        <button class="act" class:has-update={updater.phase === "available"}
          aria-label={updater.phase === "available" ? `Update to ${updater.version}` : "Check for updates"}
          title={updater.phase === "available" ? `TypeToTeX ${updater.version} is available. Click to update.` : updater.phase === "checking" ? "Checking for updates…" : updater.phase === "current" ? "You have the latest version" : "Check for updates"}
          onclick={() => (updater.phase === "available" ? updater.offer() : updater.check())}><Icon name="update" size={18} /></button>
        {/if}
        <button class="act" aria-label="Settings" title="Settings (Ctrl+,)" onclick={() => (settingsOpen = true)}><Icon name="gear" size={18} /></button>
      </nav>
      {#if railOpen}
        <nav class="rail" style:width="{railTab === 'chat' ? chatWidth : railWidth}px"><Rail bind:tab={railTab} onShare={() => (shareOpen = true)} /></nav>
        <div class="handle" role="separator" aria-orientation="vertical" onpointerdown={dragRail}></div>
      {/if}
      <div class="work {layout}" class:swapped bind:this={workArea}>
        <section class="editor-col" style:flex-basis={layout === "editor" ? "100%" : `${editorShare * 100}%`} hidden={layout === "pdf"}>
          <Tabs />
          <div class="editor-host">
            <Editor />
            {#if aiOn() && app.canEdit}<SuggestionsChip />{/if}
            {#if app.active && viewKind(app.active)}<FileViewer path={app.active} />{/if}
            {#if !app.active}<p class="empty">Pick a file on the left to start writing.</p>{/if}
          </div>
          <ProblemsDrawer />
        </section>
        {#if layout === "side" || layout === "stacked"}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
          <div
            class="handle split"
            role="separator"
            tabindex="0"
            aria-label="Resize editor and PDF"
            aria-orientation={layout === "stacked" ? "horizontal" : "vertical"}
            aria-valuenow={Math.round(editorShare * 100)}
            aria-valuemin={15}
            aria-valuemax={85}
            title="Drag to resize. Double-click to split evenly."
            onpointerdown={dragSplit}
            ondblclick={() => app.updateSettings({ split: 0.5 })}
            onkeydown={splitKey}
          >
            <!-- Jump between the source and the PDF, like Overleaf's arrows on the divider. -->
            <div class="syncbtns" onpointerdown={(e) => e.stopPropagation()} ondblclick={(e) => e.stopPropagation()} role="group" aria-label="Sync source and PDF">
              <button class="syncbtn" aria-label="Show the cursor's line in the PDF" title="Show this line in the PDF (Ctrl+Alt+J)" disabled={!app.pdf} onclick={() => app.syncToPdf()}><Icon name="arrow-right" size={13} /></button>
              <button class="syncbtn" aria-label="Show this part of the PDF in the source" title="Go to the source of what's shown in the PDF" disabled={!app.pdf} onclick={() => app.syncViewToSource()}><Icon name="arrow-left" size={13} /></button>
            </div>
          </div>
        {/if}
        <section class="preview-col" hidden={layout === "editor"}><PdfViewer /></section>
      </div>
    </div>
  {:else}
    <div class="body"><Welcome onJoin={() => (joinOpen = true)} onNew={() => (newProjectOpen = true)} onTexSetup={() => (texSetupOpen = true)} /></div>
  {/if}
</div>

<ReadingBar beside={app.project && railOpen ? 44 + (railTab === "chat" ? chatWidth : railWidth) : 0} />
<Notices />
<UpdateBanner />
<CommandPalette bind:open={paletteOpen} {actions} />
<TexSetup bind:open={texSetupOpen} />
<NewProject bind:open={newProjectOpen} />
<GitHubSheet bind:open={githubOpen} />
<ShareSheet bind:open={shareOpen} onGitHub={() => (githubOpen = true)} />
<JoinSheet bind:open={joinOpen} onGitHub={() => (githubOpen = true)} />
<PictureSheet />
{#if aiOn()}<WritingSheet /><DrawSheet />{/if}
<ConflictSheet bind:open={conflictsOpen} />
<HistorySheet bind:open={historyOpen} onGitHub={() => (githubOpen = true)} />
<SettingsSheet bind:open={settingsOpen} onTexSetup={() => (texSetupOpen = true)} />

<style>
  .helper-banner { display: flex; align-items: center; gap: 10px; padding: 8px 14px; background: color-mix(in srgb, var(--danger) 12%, var(--paper)); border-bottom: 1px solid var(--rule); }
  .helper-banner span { flex: 1; }
  .shell { height: 100%; display: flex; flex-direction: column; }
  .body { flex: 1; display: flex; min-height: 0; }
  .body > :global(.welcome) { flex: 1; }
  .activity { flex: none; width: 44px; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 8px 0; background: var(--paper); border-right: 1px solid var(--rule); }
  .activity .grow { flex: 1; }
  .act { width: 34px; height: 34px; display: grid; place-items: center; border-radius: 8px; color: var(--ink-faint); position: relative; }
  .act:hover { color: var(--ink); background: var(--paper-sunk); }
  .act.on { color: var(--accent); background: var(--accent-soft); }
  .count { position: absolute; top: 2px; right: 1px; min-width: 14px; padding: 0 3px; border-radius: 7px; font: 600 9.5px/14px var(--font-ui); text-align: center; color: white; background: var(--accent); }
  .act.has-update { color: var(--accent); }
  .act.has-update::after { content: ""; position: absolute; top: 6px; right: 6px; width: 8px; height: 8px; border-radius: 50%; background: var(--danger); box-shadow: 0 0 0 2px var(--paper); }
  .act.on::before { content: ""; position: absolute; left: -5px; top: 7px; bottom: 7px; width: 3px; border-radius: 2px; background: var(--accent); }
  .rail { flex: none; background: var(--paper); border-right: 1px solid var(--rule); min-width: 0; }
  .work { flex: 1; display: flex; min-width: 0; }
  .editor-col { display: flex; flex-direction: column; min-width: 0; flex-grow: 0; flex-shrink: 0; }
  .editor-host { flex: 1; min-height: 0; position: relative; background: var(--paper-raised); }
  .empty { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; color: var(--ink-faint); font: 15px var(--font-display); }
  .preview-col { flex: 1; min-width: 0; min-height: 0; border-left: 1px solid var(--rule); }
  .work.stacked { flex-direction: column; }
  .work.stacked .editor-col { min-height: 0; }
  .work.stacked .preview-col { border-left: 0; border-top: 1px solid var(--rule); }
  .work.pdf .preview-col { border-left: 0; }
  /* Swapped: the PDF comes first (left, or on top when stacked). */
  .work.swapped { flex-direction: row-reverse; }
  .work.stacked.swapped { flex-direction: column-reverse; }
  .work.side.swapped .preview-col { border-left: 0; border-right: 1px solid var(--rule); }
  .work.stacked.swapped .preview-col { border-top: 0; border-bottom: 1px solid var(--rule); }
  .work.side.swapped .syncbtn :global(svg) { transform: scaleX(-1); }
  .work.stacked.swapped .syncbtn :global(svg) { transform: rotate(-90deg); }
  [hidden] { display: none !important; }
  .handle { width: 5px; margin: 0 -2px; z-index: 5; cursor: col-resize; flex: none; position: relative; }
  .work.stacked .handle.split { width: auto; height: 5px; margin: -2px 0; cursor: row-resize; }
  .handle:hover, .handle:focus-visible { background: var(--accent-soft); outline: none; }
  .syncbtns { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); display: flex; flex-direction: column; gap: 4px; z-index: 6; cursor: default; }
  .work.stacked .syncbtns { flex-direction: row; }
  .work.stacked .syncbtn :global(svg) { transform: rotate(90deg); }
  .syncbtn {
    width: 22px; height: 22px; display: grid; place-items: center; padding: 0;
    border: 1px solid var(--rule); border-radius: 6px; background: var(--paper-raised); color: var(--ink-soft);
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.08);
  }
  .syncbtn:hover:not(:disabled) { color: white; background: var(--accent); border-color: var(--accent); }
  .syncbtn:disabled { opacity: 0.45; cursor: default; }
  :global(body.dragging) :global(iframe), :global(body.dragging) :global(canvas) { pointer-events: none; }
</style>
