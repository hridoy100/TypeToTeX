<script lang="ts">
  // The AI part of Settings: what it does while you write, and which models it uses.
  import { untrack } from "svelte";
  import { app } from "../store.svelte";
  import { inExtension, openExternal, pickModelFile } from "../api";
  import type { AiProvider, AiSettings } from "../ai/settings";
  import { BROWSER_MODELS, deleteDownloaded, downloadedModels, pickModel, pickVisionModel, type Downloaded, type Model, type Readiness } from "../ai/models";
  import { choose, forgetServers, gigabytes, pull, runningServers, serverAt, usable, type Server } from "../ai/server";
  import { BUILTIN_MODELS, builtin, chosen, suggested } from "../ai/builtin.svelte";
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
  /** The model used for text, kept while looking again. */
  let using = $state.raw<{ id: string; name: string; base?: string } | null>(null);
  /** The built-in model or own file in use, if one of them is. */
  const inUse = $derived(engine && using?.id === "builtin" ? chosen(engine, ai.builtinModel).id : null);
  const useBuiltin = (id: string) => setAi({ builtinModel: id, provider: ai.provider === "auto" ? "auto" : "builtin" });
  const stateOf = (id: string) => engine?.models.find((m) => m.id === id);
  async function getBuiltin(id: string, name: string) {
    try {
      await builtin.download(id);
      // Downloaded to be tried.
      useBuiltin(id);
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

  async function addFile() {
    try {
      const path = await pickModelFile();
      if (!path) return;
      const model = await builtin.add(path);
      useBuiltin(model.id);
      app.notify(`${model.name} is in use.`);
    } catch (e) {
      app.notify(`Couldn't add the model: ${String(e)}`, "error");
    }
  }
  async function removeFile(id: string) {
    await builtin.delete(id).catch((e) => app.notify(String(e), "error"));
    if (ai.builtinModel === id) setAi({ builtinModel: "" });
    lookAgain();
  }

  // Servers running on this computer, and their models.
  let servers = $state.raw<Server[] | null>(null);
  const ollama = $derived(servers?.find((s) => s.name === "Ollama"));
  const isServed = (server: Server, name: string) => using?.id === "server" && using.base === server.base && (using.name === name || `${using.name}:latest` === name);
  const useServed = (server: Server, name: string) => setAi({ provider: "server", serverUrl: server.base, serverModel: name, ...(server.base === ai.serverUrl ? {} : { serverVisionModel: "" }) });
  const seeing = $derived(servers?.find((s) => s.base === ai.serverUrl.replace(/\/+$/, ""))?.models.filter((m) => m.sees && m.chats).map((m) => m.name) ?? []);
  async function setAddress(serverUrl: string) {
    setAi({ serverUrl, serverVisionModel: "" });
    // Another server has other models.
    const server = await serverAt(serverUrl);
    const name = server && choose(server, ai.serverModel, false);
    if (name && ai.serverUrl === serverUrl) setAi({ serverModel: name });
  }
  async function setProvider(provider: AiProvider) {
    if (provider === "server") {
      // The model named before may be long gone: start with one that's there.
      const running = await runningServers(ai.serverUrl);
      if (!running.some((s) => choose(s, ai.serverModel, false) === ai.serverModel)) {
        const server = running.find((s) => usable(s).length);
        if (server) return useServed(server, choose(server, "", false)!);
      }
    }
    setAi({ provider });
  }

  // Having Ollama download another model.
  let wanted = $state("");
  let getting = $state<{ name: string; fraction: number | null; text: string; stop: AbortController } | null>(null);
  async function getServed(server: Server) {
    const name = wanted.trim();
    if (!name || getting) return;
    const stop = new AbortController();
    getting = { name, fraction: null, text: "", stop };
    try {
      await pull(server.base, name, (fraction, text) => getting && Object.assign(getting, { fraction, text: text ?? "" }), stop.signal);
      wanted = "";
      useServed(server, name);
      app.notify(`${name} is downloaded and in use.`);
    } catch (e) {
      if (!stop.signal.aborted) app.notify(String(e), "error");
    } finally {
      getting = null;
      lookAgain();
    }
  }
  /** What to know about a model before choosing it. */
  function about(size: number | undefined, sees: boolean): string {
    const memory = builtin.info?.memory;
    return [
      size && gigabytes(size),
      sees ? "Text and pictures" : "Text only",
      size && memory && size > memory * 2 ** 30 && "Larger than this computer's memory: may be very slow",
    ].filter(Boolean).join(". ") + ".";
  }

  const setAi = (patch: Partial<AiSettings>) => app.updateSettings({ ai: { ...app.settings.ai, ...patch } });

  /** Whether this window can run downloaded models; null until looked up. */
  let runsModels = $state<boolean | null>(null);
  $effect(() => void gpuProblem().then((p) => (runsModels = p === null)));

  // What the chosen models need before they can be used.
  type Status = { name: string; r: Readiness };
  let text = $state<Status | null>(null);
  let pictures = $state<Status | null>(null);
  let seq = 0;
  async function look() {
    const turn = ++seq;
    text = pictures = null;
    const settings = $state.snapshot(app.settings.ai);
    const status = async (pick: (s: AiSettings) => Promise<Model | null>): Promise<Status | null> => {
      const model = await pick(settings).catch(() => null);
      if (model && pick === pickModel && turn === seq) using = { id: model.id, name: model.name, base: model.base };
      return model && { name: model.name, r: await model.readiness().catch((e): Readiness => ({ state: "unavailable", reason: String(e) })) };
    };
    const [t, p, running] = await Promise.all([status(pickModel), status(pickVisionModel), runningServers(settings.serverUrl)]);
    if (turn === seq) [text, pictures, servers] = [t, p, running];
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
    <span>Model<small>{ai.provider === "auto" ? (engine ? "Uses a built-in model you downloaded, else one from Ollama or LM Studio. Or choose Use beside any model below." : "Uses Ollama or LM Studio when it's running, else a model TypeToTeX downloads, where this computer can run one.") : ai.provider === "builtin" ? "Uses the model you pick below." : ai.provider === "server" ? "Uses the model you pick below." : "Runs in TypeToTeX's own window, on the GPU."}</small></span>
    <select value={ai.provider} onchange={(e) => setProvider(e.currentTarget.value as AiProvider)}>
      {#each providers as [value, label] (value)}<option {value}>{label}</option>{/each}
    </select>
  </label>
  <div class="row">
    <span>For text<small>{say(text)}</small></span>
    <button class="btn" onclick={lookAgain}>Check again</button>
  </div>
  <div class="row"><span>For pictures and figures<small>{say(pictures)}</small></span></div>
  {#if engine}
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
              <button class="btn" aria-label="Use {m.name}" aria-pressed={inUse === m.id} onclick={() => useBuiltin(m.id)}>{inUse === m.id ? "In use" : "Use"}</button>
            {:else}
              <button class="btn" aria-label="Download {m.name}" onclick={() => getBuiltin(m.id, m.name)}>{s?.stored ? "Go on downloading" : "Download"}</button>
            {/if}
            {#if s?.stored}<button class="btn" aria-label="Delete {m.name}" onclick={() => removeBuiltin(m.id, m.name)}>Delete</button>{/if}
          {/if}
        </span>
      </div>
    {/each}
    {#each engine.own as m (m.id)}
      <div class="row">
        <span>{m.name}<small title={m.path}>{m.there ? `Your file. ${about(m.size, m.sees)}` : `Your file isn't at ${m.path} any more.`}</small></span>
        <span class="links">
          {#if m.there}<button class="btn" aria-label="Use {m.name}" aria-pressed={inUse === m.id} onclick={() => useBuiltin(m.id)}>{inUse === m.id ? "In use" : "Use"}</button>{/if}
          <button class="btn" aria-label="Remove {m.name}" title="Take it off this list. The file stays." onclick={() => removeFile(m.id)}>Remove</button>
        </span>
      </div>
    {/each}
    <div class="row">
      <span>Your own model<small>Any open model as a GGUF file, of any size. The file stays where it is.</small></span>
      <button class="btn" onclick={addFile}>Choose a file…</button>
    </div>
  {/if}

  <h3>Models in Ollama and LM Studio</h3>
  {#each servers ?? [] as server (server.base)}
    {#each usable(server) as m (m.name)}
      <div class="row">
        <span>{m.name}<small>{server.name}. {about(m.size, m.sees)}</small></span>
        <button class="btn" aria-label="Use {m.name}" aria-pressed={isServed(server, m.name)} onclick={() => useServed(server, m.name)}>{isServed(server, m.name) ? "In use" : "Use"}</button>
      </div>
    {:else}
      <p class="fine">{server.name} is running but has no models that run on this computer.</p>
    {/each}
  {/each}
  {#if ollama}
    <form class="row" onsubmit={(e) => { e.preventDefault(); void getServed(ollama); }}>
      <span>Get another with Ollama
        <small>{#if getting}{getting.name}: {getting.text || "starting"}{:else}Any name from <button type="button" class="link" onclick={() => openExternal("https://ollama.com/library")}>its library</button>, with the size you want.{/if}</small>
        {#if getting?.fraction != null}<span class="bar" role="progressbar" aria-label="Downloading {getting.name}" aria-valuenow={Math.round(100 * getting.fraction)} aria-valuemin="0" aria-valuemax="100"><span style:width="{100 * getting.fraction}%"></span></span>{/if}
      </span>
      <span class="links">
        {#if getting}
          <button type="button" class="btn" onclick={() => getting?.stop.abort()}>Stop</button>
        {:else}
          <input type="text" aria-label="Name of the model" placeholder="qwen3.5:27b" bind:value={wanted} spellcheck="false" autocapitalize="off" />
          <button class="btn" disabled={!wanted.trim()}>Download</button>
        {/if}
      </span>
    </form>
  {:else if servers && !servers.length}
    <div class="row">
      <span>Neither is running<small>With one of these free apps you can run any open model your computer can hold. Start it, and choose Check again.</small></span>
      <span class="links">
        <button class="btn" onclick={() => openExternal("https://ollama.com/download")}>Ollama</button>
        <button class="btn" onclick={() => openExternal("https://lmstudio.ai/download")}>LM Studio</button>
      </span>
    </div>
  {/if}

  {#if ai.provider === "server"}
    {#if seeing.length || ai.serverVisionModel}
      <label class="row">
        <span>Model for pictures</span>
        <select value={ai.serverVisionModel} onchange={(e) => setAi({ serverVisionModel: e.currentTarget.value })}>
          <option value="">Automatic</option>
          {#each new Set([...seeing, ...(ai.serverVisionModel ? [ai.serverVisionModel] : [])]) as m (m)}<option value={m}>{m}</option>{/each}
        </select>
      </label>
    {/if}
    <label class="row">
      <span>Server address<small>For another server on this computer that speaks OpenAI's protocol. Ollama and LM Studio are found by themselves.</small></span>
      <input type="text" value={ai.serverUrl} spellcheck="false" onchange={(e) => setAddress(e.currentTarget.value.trim())} />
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
  .row .btn[aria-pressed="true"] { background: var(--accent-soft); color: var(--accent); }
  em { margin-left: 8px; padding: 1px 6px; border-radius: 8px; background: var(--accent-soft); color: var(--accent); font: 11px/1.5 var(--font-ui); white-space: nowrap; }
  .link { padding: 0; border: none; background: none; font: inherit; color: var(--accent); text-decoration: underline; cursor: pointer; }
  .links input[type="text"] { width: 150px; }
  .fine { margin: 6px 0 8px; font-size: 12px; color: var(--ink-faint); }
  .bar { display: block; width: 240px; height: 4px; margin-top: 7px; border-radius: 2px; background: var(--rule); overflow: hidden; }
  .bar span { display: block; height: 100%; background: var(--accent); }
  select, input[type="text"] { font: inherit; color: var(--ink); background: var(--paper-raised); border: 1px solid var(--rule); border-radius: 6px; padding: 4px 6px; max-width: 260px; }
  input[type="text"] { width: 220px; }
  input[type="checkbox"] { accent-color: var(--accent); width: 16px; height: 16px; flex: none; }
</style>
