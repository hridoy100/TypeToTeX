<script lang="ts">
  // The AI part of Settings: what it does while you write, and which models it uses.
  import { untrack } from "svelte";
  import { app } from "../store.svelte";
  import { inExtension, openExternal } from "../api";
  import type { AiProvider, AiSettings } from "../ai/settings";
  import { BROWSER_MODELS, deleteDownloaded, downloadedModels, pickModel, pickVisionModel, type Downloaded, type Model, type Readiness } from "../ai/models";
  import { forgetServers, remote, serverAt } from "../ai/server";
  import { BUILTIN_MODELS, builtin, chosen, gigabytes, suggested } from "../ai/builtin.svelte";
  import { VISION_MODELS } from "../ai/vision";
  import { gpuProblem } from "../ai/gpu";
  import { suggestions } from "../ai/suggestions.svelte";
  import ModelGate from "./ModelGate.svelte";

  const ai = $derived(app.settings.ai);
  // Models run by the engine in the app, on computers that have one.
  const engine = $derived(builtin.info?.available ? builtin.info : null);
  const providers: Array<[AiProvider, string]> = $derived([
    ["auto", "Automatic"],
    ...(engine ? [["builtin", "Built into TypeToTeX"] as [AiProvider, string]] : []),
    ["server", "Ollama, LM Studio or another server"],
    ["webllm", engine ? "A small model in the window" : "A model TypeToTeX downloads"],
    ...(inExtension ? [["chrome", "Chrome's built-in model"] as [AiProvider, string]] : []),
  ]);
  const inUse = $derived(engine && chosen(engine, ai.builtinModel).id);
  const stateOf = (id: string) => engine?.models.find((m) => m.id === id);
  async function getBuiltin(id: string, name: string) {
    try {
      await builtin.download(id);
      // Downloaded to be tried.
      setAi({ builtinModel: id });
      app.notify(`${name} is downloaded and in use.`);
    } catch (e) {
      if (!/was stopped/.test(String(e))) app.notify(`Couldn't download ${name}: ${String(e)}`, "error");
    }
    lookAgain();
  }
  async function removeBuiltin(id: string, name: string) {
    try {
      await builtin.delete(id);
      app.notify(`${name} was deleted from this computer.`);
    } catch (e) {
      app.notify(`Couldn't delete ${name}: ${String(e)}`, "error");
    }
    if (ai.builtinModel === id) setAi({ builtinModel: "" });
    lookAgain();
  }

  const setAi = (patch: Partial<AiSettings>) => app.updateSettings({ ai: { ...app.settings.ai, ...patch } });

  /** Whether this window can run downloaded models; null until looked up. */
  let runsModels = $state<boolean | null>(null);
  $effect(() => void gpuProblem().then((p) => (runsModels = p === null)));

  // What the chosen models need before they can be used.
  type Status = { name: string; r: Readiness };
  let text = $state<Status | null>(null);
  let pictures = $state<Status | null>(null);
  let served = $state<string[]>([]);
  let seq = 0;
  async function look() {
    const turn = ++seq;
    text = pictures = null;
    const settings = $state.snapshot(app.settings.ai);
    const status = async (pick: (s: AiSettings) => Promise<Model | null>): Promise<Status | null> => {
      const model = await pick(settings).catch(() => null);
      return model && { name: model.name, r: await model.readiness().catch((e): Readiness => ({ state: "unavailable", reason: String(e) })) };
    };
    const [t, p, server] = await Promise.all([status(pickModel), status(pickVisionModel), serverAt(settings.serverUrl)]);
    if (turn === seq) [text, pictures, served] = [t, p, server?.models.filter((m) => !remote(m)) ?? []];
  }
  function lookAgain() {
    forgetServers();
    void look();
    void suggestions.refresh();
  }
  $effect(() => void builtin.look().catch(() => {}));
  $effect(() => {
    if (!ai.enabled) return;
    void [ai.provider, ai.builtinModel, ai.model, ai.visionModel, ai.serverUrl, ai.serverModel, ai.serverVisionModel];
    untrack(() => void look());
  });

  function say(s: Status | null): string {
    if (!s) return "Checking…";
    switch (s.r.state) {
      case "ready": return `${s.name} is ready.`;
      case "download": return `${s.name} will be downloaded (${s.r.size}) the first time you use it, after you agree.`;
      case "downloading": return `${s.name} is being downloaded.`;
      case "unavailable": return s.r.reason;
    }
  }
  const missing = $derived([text, pictures].some((s) => s?.r.state === "unavailable"));

  // Models downloaded into this window, and the space they take.
  let downloads = $state<Downloaded[]>([]);
  let deleting = $state<string | null>(null);
  const refreshDownloads = async () => (downloads = runsModels ? await downloadedModels().catch(() => []) : []);
  $effect(() => {
    void runsModels;
    untrack(() => {
      void refreshDownloads();
      if (ai.enabled) void suggestions.refresh();
    });
  });
  async function remove(m: Downloaded) {
    deleting = m.id;
    try {
      await deleteDownloaded(m.id);
      app.notify(`${m.name} was deleted from this computer.`);
    } catch (e) {
      app.notify(`Couldn't delete ${m.name}: ${String(e)}`, "error");
    } finally {
      deleting = null;
      void refreshDownloads();
      lookAgain();
    }
  }
</script>

<label class="row">
  <span>AI features<small>Chat, AI Fix for errors, better writing, sentence suggestions, figure descriptions, and tables and formulas from pictures. Everything runs on your computer. Off hides it all and frees the memory models use.</small></span>
  <input type="checkbox" role="switch" checked={ai.enabled} onchange={(e) => setAi({ enabled: e.currentTarget.checked })} />
</label>

<h3>While you write</h3>
<label class="row">
  <span>Suggest words<small>Words from your project first, then common academic and similar words. Tab takes the first, ↓ picks another, Esc closes the list. Needs no AI model.</small></span>
  <input type="checkbox" checked={app.settings.wordHints} onchange={(e) => app.updateSettings({ wordHints: e.currentTarget.checked })} />
</label>
{#if ai.enabled}
  <label class="row">
    <span>Suggest the rest of the sentence<small>In grey text when you pause after a space. Tab accepts, Ctrl+→ takes one word, Esc dismisses, Alt+\ asks now.</small></span>
    <input type="checkbox" checked={ai.suggestions} onchange={(e) => setAi({ suggestions: e.currentTarget.checked })} />
  </label>
  {#if ai.suggestions}
    <div class="row sub">
      <span>{suggestions.model ? `On, with ${suggestions.model}.` : suggestions.model === null ? "Needs a model on this computer." : "Looking for a model…"}</span>
      {#if suggestions.model === null && suggestions.setup.phase === "idle"}<button class="btn" onclick={() => suggestions.turnOn()}>Set it up</button>{/if}
    </div>
    <ModelGate run={suggestions.setup} purpose="Autocomplete" working="Getting ready…" onclose={() => {}} />
  {/if}

  <h3>Models</h3>
  <label class="row">
    <span>Model<small>{ai.provider === "auto" ? (engine ? "Uses a downloaded model from the list below, else Ollama or LM Studio when it's running." : "Uses Ollama or LM Studio when it's running, else a model TypeToTeX downloads, where this computer can run one.") : ai.provider === "builtin" ? "Uses the model you pick below." : ai.provider === "server" ? "Any server on this computer that speaks OpenAI's protocol." : "Runs in TypeToTeX's own window, on the GPU."}</small></span>
    <select value={ai.provider} onchange={(e) => setAi({ provider: e.currentTarget.value as AiProvider })}>
      {#each providers as [value, label] (value)}<option {value}>{label}</option>{/each}
    </select>
  </label>
  <div class="row">
    <span>For text<small>{say(text)}</small></span>
    <button class="btn" onclick={lookAgain}>Check again</button>
  </div>
  <div class="row"><span>For pictures and figures<small>{say(pictures)}</small></span></div>
  {#if engine && (ai.provider === "auto" || ai.provider === "builtin")}
    <h3>Built-in models</h3>
    <p class="fine">Each one writes, fixes and looks at pictures. Download one or several and switch between them. This computer has {engine.memory} GB of memory.</p>
    {#each BUILTIN_MODELS as m (m.id)}
      {@const s = stateOf(m.id)}
      {@const done = builtin.arriving[m.id]}
      <div class="row">
        <span>{m.name}{#if m.id === suggested(engine.memory).id}<em>Suggested for this computer</em>{/if}
          <small>{done !== undefined ? `${gigabytes(done)} of ${gigabytes(m.size)}` : `${gigabytes(m.size)}. ${m.memory > engine.memory ? `Made for computers with ${m.memory} GB of memory: slow or too big here.` : m.note}`}</small>
          {#if done !== undefined}<span class="bar" role="progressbar" aria-label="Downloading {m.name}" aria-valuenow={Math.round((100 * done) / m.size)} aria-valuemin="0" aria-valuemax="100"><span style:width="{(100 * done) / m.size}%"></span></span>{/if}
        </span>
        <span class="links">
          {#if done !== undefined}
            <button class="btn" aria-label="Stop downloading {m.name}" onclick={() => builtin.stopDownload(m.id)}>Stop</button>
          {:else}
            {#if s?.ready}
              <button class="btn" aria-label="Use {m.name}" aria-pressed={inUse === m.id} onclick={() => setAi({ builtinModel: m.id })}>{inUse === m.id ? "In use" : "Use"}</button>
            {:else}
              <button class="btn" aria-label="Download {m.name}" onclick={() => getBuiltin(m.id, m.name)}>{s?.stored ? "Go on downloading" : "Download"}</button>
            {/if}
            {#if s?.stored}<button class="btn" aria-label="Delete {m.name}" onclick={() => removeBuiltin(m.id, m.name)}>Delete</button>{/if}
          {/if}
        </span>
      </div>
    {/each}
  {/if}
  {#if missing}
    <div class="row">
      <span>Get a model server<small>Free. Install one, start it, and choose Check again.</small></span>
      <span class="links">
        <button class="btn" onclick={() => openExternal("https://ollama.com/download")}>Ollama</button>
        <button class="btn" onclick={() => openExternal("https://lmstudio.ai/download")}>LM Studio</button>
      </span>
    </div>
  {/if}

  {#if ai.provider === "server"}
    <datalist id="served-models">{#each served as m (m)}<option value={m}></option>{/each}</datalist>
    <label class="row">
      <span>Server address<small>Ollama: http://localhost:11434/v1. LM Studio: http://localhost:1234/v1.</small></span>
      <input type="text" value={ai.serverUrl} spellcheck="false" onchange={(e) => setAi({ serverUrl: e.currentTarget.value.trim() })} />
    </label>
    <label class="row">
      <span>Model name</span>
      <input type="text" list="served-models" value={ai.serverModel} spellcheck="false" onchange={(e) => setAi({ serverModel: e.currentTarget.value.trim() })} />
    </label>
    <label class="row">
      <span>Vision model name<small>One that can look at pictures, such as qwen2.5vl:3b or gemma3:4b. Empty uses the model above.</small></span>
      <input type="text" list="served-models" value={ai.serverVisionModel} placeholder={ai.serverModel} spellcheck="false" onchange={(e) => setAi({ serverVisionModel: e.currentTarget.value.trim() })} />
    </label>
  {:else if runsModels && (ai.provider === "webllm" || (ai.provider === "auto" && !engine))}
    <label class="row">
      <span>Downloaded model for text<small>{BROWSER_MODELS.find((m) => m.id === ai.model)?.note ?? ""}</small></span>
      <select value={ai.model} onchange={(e) => setAi({ model: e.currentTarget.value })}>
        {#each BROWSER_MODELS as m (m.id)}<option value={m.id}>{m.name} ({m.size})</option>{/each}
      </select>
    </label>
    <label class="row">
      <span>Downloaded model for pictures<small>{VISION_MODELS.find((m) => m.id === ai.visionModel)?.note ?? ""}</small></span>
      <select value={ai.visionModel} onchange={(e) => setAi({ visionModel: e.currentTarget.value })}>
        {#each VISION_MODELS as m (m.id)}<option value={m.id}>{m.name} ({m.size})</option>{/each}
      </select>
    </label>
  {/if}
{/if}
{#each downloads as m (m.id)}
  <div class="row sub">
    <span>{m.name} is downloaded<small>{m.use} · {m.size}</small></span>
    <button class="btn" disabled={deleting !== null} onclick={() => remove(m)}>{deleting === m.id ? "Deleting…" : "Delete"}</button>
  </div>
{/each}

<h3>Accessibility</h3>
<label class="row">
  <span>Point out figures without a description<small>For readers using a screen reader. {ai.enabled ? "A Describe button drafts one, which you check before it goes in." : "They hear the description in place of the picture."}</small></span>
  <input type="checkbox" checked={ai.figureNotes} onchange={(e) => setAi({ figureNotes: e.currentTarget.checked })} />
</label>

<style>
  h3 { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-faint); font-weight: 500; margin: 18px 0 4px; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 8px 0; border-top: 1px solid var(--rule); }
  .row > span { color: var(--ink-soft); }
  .row small { display: block; font-size: 11.5px; color: var(--ink-faint); max-width: 360px; }
  .row.sub { border-top: none; padding-top: 0; padding-left: 14px; font-size: 13px; }
  .links { display: flex; gap: 6px; flex: none; }
  .links .btn[aria-pressed="true"] { background: var(--accent-soft); color: var(--accent); }
  em { margin-left: 8px; padding: 1px 6px; border-radius: 8px; background: var(--accent-soft); color: var(--accent); font: 11px/1.5 var(--font-ui); white-space: nowrap; }
  .fine { margin: 6px 0 8px; font-size: 12px; color: var(--ink-faint); }
  .bar { display: block; width: 240px; height: 4px; margin-top: 7px; border-radius: 2px; background: var(--rule); overflow: hidden; }
  .bar span { display: block; height: 100%; background: var(--accent); }
  select, input[type="text"] { font: inherit; color: var(--ink); background: var(--paper-raised); border: 1px solid var(--rule); border-radius: 6px; padding: 4px 6px; max-width: 260px; }
  input[type="text"] { width: 220px; }
  input[type="checkbox"] { accent-color: var(--accent); width: 16px; height: 16px; flex: none; }
</style>
