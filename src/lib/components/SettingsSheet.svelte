<script lang="ts">
  import { untrack } from "svelte";
  import Sheet from "./Sheet.svelte";
  import AiSettings from "./AiSettings.svelte";
  import { app } from "../store.svelte";
  import type { Engine, Entry } from "../api";
  import { editorThemes, TYPETOTEX_THEME } from "../editor/themes";
  import ThemeSwatch from "./ThemeSwatch.svelte";
  import { COMPILE_MODES, type CompileMode } from "../compileModes";
  import { updater } from "../updater.svelte";
  import { preview } from "../sounds";
  import { reader, SPEEDS } from "../voice/reader.svelte";
  import { english, voices, type Voice } from "../voice/speaker";
  import { heart, HEART } from "../voice/heart.svelte";
  import { KEYBOARDS, keyboardById } from "../keyboards";

  const SOUNDS = [
    { key: "soundTyping", sample: "typing", name: "Typing", detail: "The sound of a real keyboard as you type. Pick one below." },
    { key: "soundSuccess", sample: "success", name: "Compile worked", detail: "A bright chime, and a brighter one when you fix your errors." },
    { key: "soundError", sample: "error", name: "Compile errors", detail: "A gentle low tone, so you notice without looking." },
    { key: "soundMilestones", sample: "milestone", name: "Word milestones", detail: "A sparkle and a cheer for every 100 words you write." },
  ] as const;
  import { api, inDesktopApp, inExtension, openExternal } from "../api";

  let chrome = $state<{ browsers: string[]; extensionId: string } | null>(null);
  $effect(() => {
    if (open && inDesktopApp) api.chromeStatus().then((s) => (chrome = s)).catch(() => (chrome = null));
  });

  // The voices of this computer, looked for when they are first shown.
  let found = $state.raw<Voice[] | null>(null);
  let usual = $state("");
  const lookForVoices = async () => {
    found = await voices();
    usual = (await reader.voice())?.name ?? "";
  };
  $effect(() => {
    if (open && section === "Sounds") void untrack(lookForVoices);
  });
  let heartTrouble = $state("");
  async function getHeart() {
    heartTrouble = "";
    try {
      await heart.download();
      await app.updateSettings({ readVoice: HEART.id });
    } catch (e) {
      // Stopped by the user: what arrived is kept, and the button says so.
      if (!/was stopped/.test(String(e))) heartTrouble = e instanceof Error ? e.message : String(e);
    }
    await lookForVoices();
  }
  async function deleteHeart() {
    if (app.settings.readVoice === HEART.id) {
      reader.stop();
      await app.updateSettings({ readVoice: "" });
    }
    await heart.delete().catch((e) => (heartTrouble = String(e)));
    await lookForVoices();
  }
  const groups = $derived([["English", found?.filter(english) ?? []], ["Other languages", found?.filter((v) => !english(v)) ?? []]] as Array<[string, Voice[]]>);

  const updateStatus = $derived(
    updater.phase === "checking" ? "Checking…"
    : updater.phase === "current" ? "You have the latest version."
    : updater.phase === "available" ? `Version ${updater.version} is available.`
    : updater.phase === "downloading" ? `Downloading ${updater.version}…`
    : updater.phase === "error" ? "Couldn't check for updates. Try again later."
    : "",
  );

  let { open = $bindable(false), onTexSetup }: { open?: boolean; onTexSetup: () => void } = $props();

  const sections = ["General", "Themes", "Sounds", "AI"] as const;
  let section = $state<(typeof sections)[number]>("General");
  // AI Fix and the chat ask for Settings to show their models, which are under AI.
  $effect(() => {
    if (app.settingsAsk) section = "AI";
  });
  function moveTab(e: KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const step = e.key === "ArrowRight" ? 1 : sections.length - 1;
    section = sections[(sections.indexOf(section) + step) % sections.length];
    document.getElementById(`settings-tab-${section}`)?.focus();
  }

  function texFiles(entries: Entry[], out: string[] = []): string[] {
    for (const e of entries) e.children ? texFiles(e.children, out) : e.name.endsWith(".tex") && out.push(e.path);
    return out;
  }

  const engines: Array<[Engine | null, string]> = [
    [null, "Automatic"],
    ["pdflatex", "pdfLaTeX"],
    ["xelatex", "XeLaTeX"],
    ["lualatex", "LuaLaTeX"],
  ];
</script>

<Sheet title="Settings" bind:open width={600}>
  {#snippet tabs()}
    <div class="sections" role="tablist" aria-label="Settings">
      {#each sections as name (name)}
        <button role="tab" id="settings-tab-{name}" aria-controls="settings-panel" aria-selected={section === name} tabindex={section === name ? 0 : -1}
          onclick={() => (section = name)} onkeydown={moveTab}>{name}</button>
      {/each}
    </div>
  {/snippet}

  <div role="tabpanel" id="settings-panel" aria-labelledby="settings-tab-{section}">
  {#if section === "AI"}
  <AiSettings />
  {:else if section === "Themes"}
  <div class="row">
    <span>Theme</span>
    <div class="seg">
      {#each [["white", "White"], ["light", "Paper"], ["dark", "Dark"], ["system", "System"]] as [value, label] (value)}
        <button class:on={app.settings.theme === value} title={value === "light" ? "Warm off-white" : value === "system" ? "White or Dark, following your computer" : ""} onclick={() => app.updateSettings({ theme: value as "system" | "light" | "white" | "dark" })}>{label}</button>
      {/each}
    </div>
  </div>
  <div class="row">
    <span>PDF in the dark theme<small>Dark pages are easier on the eyes; white shows the document as it will print.</small></span>
    <div class="seg">
      <button class:on={app.settings.pdfDark} onclick={() => app.updateSettings({ pdfDark: true })}>Dark</button>
      <button class:on={!app.settings.pdfDark} onclick={() => app.updateSettings({ pdfDark: false })}>White</button>
    </div>
  </div>
  <div class="themes">
    <span class="label">Editor colours</span>
    <div class="grid">
      <ThemeSwatch id={TYPETOTEX_THEME} name="TypeToTeX" selected={app.settings.editorTheme === TYPETOTEX_THEME} onpick={() => app.updateSettings({ editorTheme: TYPETOTEX_THEME })} />
      {#each editorThemes as t (t.id)}
        <ThemeSwatch id={t.id} name={t.name} colors={t.colors} selected={app.settings.editorTheme === t.id} onpick={() => app.updateSettings({ editorTheme: t.id })} />
      {/each}
    </div>
  </div>
  {:else if section === "Sounds"}
  {#each SOUNDS as snd (snd.key)}
    <div class="row">
      <label class="lab" for={snd.key}>{snd.name}<small>{snd.detail}</small></label>
      <span class="ctl">
        <button class="btn ghost try" aria-label="Play the {snd.name.toLowerCase()} sound" title="Play it" onclick={() => preview(snd.sample)}>▶</button>
        <input id={snd.key} type="checkbox" checked={app.settings[snd.key]} onchange={(e) => { app.updateSettings({ [snd.key]: e.currentTarget.checked }); if (e.currentTarget.checked) preview(snd.sample); }} />
      </span>
    </div>
    {#if snd.key === "soundTyping"}
      <div class="row sub">
        <label class="lab" for="soundKeyboard">Keyboard<small>{keyboardById(app.settings.soundKeyboard).detail}</small></label>
        <select id="soundKeyboard" value={app.settings.soundKeyboard}
          onchange={(e) => { void app.updateSettings({ soundKeyboard: e.currentTarget.value }); preview("typing"); }}>
          {#each KEYBOARDS as kb (kb.id)}<option value={kb.id}>{kb.name}</option>{/each}
        </select>
      </div>
    {/if}
  {/each}
  <div class="row">
    <label class="lab" for="soundVolume">Volume</label>
    <input id="soundVolume" type="range" min="0" max="1" step="0.05" value={app.settings.soundVolume}
      oninput={(e) => app.updateSettings({ soundVolume: +e.currentTarget.value })}
      onchange={() => preview("success")} />
  </div>
  <h3>Read aloud</h3>
  <p class="note">Ctrl+Alt+R reads the selection, or your paper from the cursor, with formulas in words. The voices run on your computer, so your text never leaves it.</p>
  {#if heart.status}
    <div class="row">
      <span class="lab">Heart, a natural voice<small>{heart.status.ready ? "Runs on your computer, offline." : `American English. Downloads ${Math.round(heart.size / 1e6)} MB once, then runs on your computer, offline.`}</small>
        {#if heart.arrived !== null}<span class="load" role="progressbar" aria-label="Downloading Heart" aria-valuenow={Math.round((100 * heart.arrived) / heart.size)} aria-valuemin="0" aria-valuemax="100"><span style:width="{(100 * heart.arrived) / heart.size}%"></span></span><small>{Math.round(heart.arrived / 1e6)} of {Math.round(heart.size / 1e6)} MB</small>{/if}
        {#if heartTrouble}<small class="bad" role="alert">{heartTrouble}</small>{/if}
      </span>
      {#if heart.arrived !== null}<button class="btn" onclick={() => heart.stopDownload()} aria-label="Stop downloading Heart">Stop</button>
      {:else if heart.status.ready}<button class="btn" onclick={deleteHeart} aria-label="Delete the Heart voice">Delete</button>
      {:else}<button class="btn" onclick={getHeart} aria-label="Download the Heart voice">{heart.status.stored ? "Go on downloading" : "Download"}</button>{/if}
    </div>
  {/if}
  {#if found && !found.length}
    <p class="note" role="status">No voice was found on this computer. {heart.status ? "Download Heart, or add" : "Add"} one in your system's speech settings. On Linux, install speech-dispatcher and espeak-ng.</p>
  {:else}
    <div class="row">
      <label class="lab" for="readVoice">Voice<small>Formulas are said in English.</small></label>
      <span class="ctl">
        <button class="btn ghost try" aria-label="Hear this voice" title="Hear it" onclick={() => reader.sample()}>▶</button>
        <select id="readVoice" value={found?.some((v) => v.id === app.settings.readVoice) ? app.settings.readVoice : ""} onchange={(e) => reader.change({ readVoice: e.currentTarget.value })}>
          <option value="">Automatic{usual && !app.settings.readVoice ? ` (${usual})` : ""}</option>
          {#each groups as [name, list] (name)}{#if list.length}<optgroup label={name}>{#each list as v (v.id)}<option value={v.id}>{v.name} ({v.language})</option>{/each}</optgroup>{/if}{/each}
        </select>
      </span>
    </div>
    <div class="row">
      <label class="lab" for="readSpeed">Speed</label>
      <select id="readSpeed" value={String(app.settings.readSpeed)} onchange={(e) => reader.change({ readSpeed: +e.currentTarget.value })}>
        {#each SPEEDS as s (s)}<option value={String(s)}>{s}×</option>{/each}
      </select>
    </div>
    <div class="row">
      <label class="lab" for="readAnswers">Read the AI's answers aloud<small>Leave this off if you use a screen reader, which reads them already.</small></label>
      <input id="readAnswers" type="checkbox" checked={app.settings.readAnswers} onchange={(e) => app.updateSettings({ readAnswers: e.currentTarget.checked })} />
    </div>
  {/if}
  {:else}
  <h3>Editor</h3>
  <div class="row">
    <span>Editor text size</span>
    <div class="stepper">
      <button class="btn" onclick={() => app.updateSettings({ editorFontSize: Math.max(10, app.settings.editorFontSize - 1) })}>−</button>
      <span>{app.settings.editorFontSize}px</span>
      <button class="btn" onclick={() => app.updateSettings({ editorFontSize: Math.min(24, app.settings.editorFontSize + 1) })}>+</button>
    </div>
  </div>
  <label class="row">
    <span>Wrap long lines</span>
    <input type="checkbox" checked={app.settings.wordWrap} onchange={(e) => app.updateSettings({ wordWrap: e.currentTarget.checked })} />
  </label>

  <h3>Compiling</h3>
  <label class="row">
    <span>Compile when saving</span>
    <input type="checkbox" checked={app.settings.compileOnSave} onchange={(e) => app.updateSettings({ compileOnSave: e.currentTarget.checked })} />
  </label>
  <label class="row">
    <span>Live preview <small>The PDF follows while you type, before you save. Uses more battery</small></span>
    <input type="checkbox" checked={app.settings.livePreview} onchange={(e) => app.updateSettings({ livePreview: e.currentTarget.checked })} />
  </label>

  <label class="row">
    <span>Compile mode <small>{COMPILE_MODES.find((m) => m.id === app.settings.compileMode)?.detail}</small></span>
    <select value={app.settings.compileMode} onchange={(e) => app.updateSettings({ compileMode: e.currentTarget.value as CompileMode })}>
      {#each COMPILE_MODES as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
    </select>
  </label>

  {#if app.project}
    <label class="row">
      <span>Main document</span>
      <select value={app.mainFile ?? ""} onchange={(e) => app.setMainFile(e.currentTarget.value)}>
        {#each texFiles(app.tree) as f (f)}<option value={f}>{f}</option>{/each}
      </select>
    </label>
    <label class="row">
      <span>Engine</span>
      <select value={app.engine ?? ""} onchange={(e) => app.setEngine((e.currentTarget.value || null) as Engine | null)}>
        {#each engines as [value, label] (label)}<option value={value ?? ""}>{label}</option>{/each}
      </select>
    </label>
    <p class="note">Saved with this project. Automatic uses a <code>% !TeX program</code> comment if the document has one, otherwise pdfLaTeX.</p>
  {/if}

  <div class="row">
    <span>TeX distribution</span>
    <button class="btn" onclick={() => { open = false; onTexSetup(); }}>Check TeX setup…</button>
  </div>

  <h3>Updates</h3>
  <div class="row">
    <span>TypeToTeX {__APP_VERSION__}<small>{inDesktopApp ? updateStatus || "Checks for new versions automatically." : inExtension ? "Updated together with the TypeToTeX app." : "Updates work in the desktop app."}</small></span>
    {#if updater.phase === "available"}
      <button class="btn primary" onclick={() => updater.install()}>Update now</button>
    {:else}
      <button class="btn" disabled={!inDesktopApp || updater.phase === "checking" || updater.phase === "downloading"} onclick={() => updater.check()}>Check for updates</button>
    {/if}
  </div>

  {#if inDesktopApp}
    <h3>Chrome extension</h3>
    <div class="row">
      <span>Use TypeToTeX in a Chrome tab
        <small>{chrome?.browsers.length ? `Ready for ${chrome.browsers.join(", ")}. Add the extension, and it compiles with this app.` : "No Chrome, Brave or Edge found on this computer."}</small>
      </span>
      <button class="btn" onclick={() => openExternal("https://github.com/hridoy100/TypeToTeX#chrome-extension")}>How to add it</button>
    </div>
  {/if}
  {/if}
  </div>
</Sheet>

<style>
  .sections { display: flex; gap: 20px; border-bottom: 1px solid var(--rule); padding: 0 22px; }
  .sections button { color: var(--ink-soft); padding: 6px 2px 9px; border-bottom: 2px solid transparent; margin-bottom: -1px; font-weight: 500; }
  .sections button[aria-selected="true"] { color: var(--ink); border-bottom-color: var(--accent); }
  h3 { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-faint); font-weight: 500; margin: 18px 0 4px; }
  h3:first-child { margin-top: 0; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 8px 0; border-top: 1px solid var(--rule); }
  [role="tabpanel"] > .row:first-child { border-top: none; padding-top: 0; }
  .row > span { color: var(--ink-soft); }
  .row small { display: block; font-size: 11.5px; color: var(--ink-faint); max-width: 320px; }
  .themes { padding: 8px 0; border-top: 1px solid var(--rule); }
  .label { color: var(--ink-soft); display: block; margin-bottom: 8px; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .seg { display: flex; border: 1px solid var(--rule); border-radius: 7px; overflow: hidden; }
  .seg button { padding: 4px 12px; }
  .seg button.on { background: var(--accent); color: white; }
  .stepper { display: flex; align-items: center; gap: 4px; }
  .stepper span { width: 44px; text-align: center; font-variant-numeric: tabular-nums; }
  select { font: inherit; color: var(--ink); background: var(--paper-raised); border: 1px solid var(--rule); border-radius: 6px; padding: 4px 6px; max-width: 280px; }
  input[type="checkbox"] { accent-color: var(--accent); width: 16px; height: 16px; }
  .row.sub { border-top: none; padding-top: 0; }
  .row.sub .lab { padding-left: 14px; font-size: 13px; }
  .lab { color: var(--ink-soft); flex: 1; cursor: pointer; }
  .ctl { display: flex; align-items: center; gap: 10px; }
  .try { font-size: 11px; padding: 3px 8px; color: var(--ink-faint); }
  .try:hover { color: var(--accent); }
  input[type="range"] { accent-color: var(--accent); width: 160px; }
  .load { display: block; height: 4px; margin-top: 6px; border-radius: 2px; background: var(--rule); overflow: hidden; }
  .load span { display: block; height: 100%; background: var(--accent); }
  .bad { color: var(--danger); }
  .note { font-size: 12px; color: var(--ink-faint); margin: 2px 0 8px; }
  .note code { font: 11px var(--font-mono); }
</style>
