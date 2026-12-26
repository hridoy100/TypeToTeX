<script lang="ts">
  // Connect a GitHub account, link the open project to a repository, and sync.
  import Sheet from "./Sheet.svelte";
  import Icon from "./Icon.svelte";
  import { sharing } from "../together/together.svelte";
  import { collab } from "../collab.svelte";
  import { app } from "../store.svelte";
  import { api, confirmAction, openExternal, type DeviceCode, type RepoInfo } from "../api";

  let { open = $bindable(false) }: { open?: boolean } = $props();

  const TOKEN_URL = "https://github.com/settings/tokens/new?scopes=repo&description=TypeToTeX";

  let code = $state<DeviceCode | null>(null);
  let waiting = $state(false);
  let useToken = $state(false);
  let token = $state("");
  let busy = $state(false);
  let error = $state("");

  let repos = $state<RepoInfo[] | null>(null);
  let query = $state("");
  let picked = $state<RepoInfo | null>(null);
  let branch = $state("");
  let newName = $state("");
  let newPrivate = $state(true);

  $effect(() => {
    if (open) {
      error = "";
      app.refreshGitHub();
    }
  });

  // Load the repository list once signed in with a project that isn't linked yet.
  $effect(() => {
    if (open && app.github.login && app.project && !app.github.link && repos === null) loadRepos();
  });

  $effect(() => {
    if (app.project && !newName) newName = slug(app.project.name);
  });

  const shown = $derived(
    (repos ?? []).filter((r) => r.canPush && r.fullName.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 50),
  );

  function slug(name: string) {
    return name.trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "latex-project";
  }

  async function guard(work: () => Promise<void>) {
    busy = true;
    error = "";
    try {
      await work();
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }

  function startLogin() {
    return guard(async () => {
      code = await api.githubStartLogin();
      waiting = true;
      openExternal(code.verificationUri);
      try {
        await api.githubFinishLogin(code);
        await app.refreshGitHub();
        app.notify(`Signed in to GitHub as ${app.github.login}`);
      } finally {
        waiting = false;
        code = null;
      }
    });
  }

  function saveToken() {
    return guard(async () => {
      const login = await api.githubUseToken(token);
      token = "";
      useToken = false;
      await app.refreshGitHub();
      app.notify(`Signed in to GitHub as ${login}`);
    });
  }

  async function signOut() {
    if (!(await confirmAction("Sign out of GitHub on this computer? Project links are kept."))) return;
    await guard(async () => {
      await api.githubSignOut();
      repos = null;
      await app.refreshGitHub();
    });
  }

  function loadRepos() {
    repos = [];
    return guard(async () => {
      repos = await api.githubRepos();
    });
  }

  function pick(r: RepoInfo) {
    picked = r;
    branch = r.defaultBranch;
  }

  function link(owner: string, repo: string, br: string) {
    return guard(async () => {
      await api.githubLink(owner, repo, br.trim() || "main");
      await app.refreshGitHub();
      picked = null;
      await collab.syncNow();
    });
  }

  function create() {
    return guard(async () => {
      const r = await api.githubCreateRepo(slug(newName), newPrivate);
      repos = [r, ...(repos ?? [])];
      await link(r.owner, r.name, r.defaultBranch);
    });
  }

  async function unlink() {
    if (!(await confirmAction("Stop syncing this project with GitHub? Nothing is deleted on either side."))) return;
    await guard(async () => {
      await api.githubUnlink();
      await app.refreshGitHub();
    });
  }

  function setAuto(auto: boolean) {
    return guard(async () => {
      await api.setAutoSync(auto);
      await app.refreshGitHub();
    });
  }

  function since(seconds?: number | null) {
    if (!seconds) return "not yet";
    const mins = Math.round((Date.now() / 1000 - seconds) / 60);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins} min ago`;
    return new Date(seconds * 1000).toLocaleString();
  }

  async function copy(text: string) {
    await navigator.clipboard?.writeText(text).catch(() => {});
    app.notify("Code copied");
  }
</script>

<Sheet title="GitHub" bind:open width={560}>
  {#if !app.github.login}
    <p class="lead">Connect your GitHub account to keep a project in a repository. Syncing sends your changes and brings back changes made elsewhere, such as on github.com or by a co-author. Git doesn't need to be installed.</p>

    {#if code}
      <div class="device">
        <p>Enter this code on the GitHub page that just opened:</p>
        <button class="code" title="Copy" onclick={() => copy(code!.userCode)}>{code.userCode}</button>
        <div class="actions">
          <button class="btn" onclick={() => openExternal(code!.verificationUri)}>Open GitHub again</button>
          {#if waiting}<span class="wait"><span class="spin"></span> Waiting for you to approve…</span>{/if}
        </div>
      </div>
    {:else if app.github.deviceFlow && !useToken}
      <div class="actions">
        <button class="btn primary" disabled={busy} onclick={startLogin}>Sign in with GitHub</button>
        <button class="link" onclick={() => (useToken = true)}>Use a token instead</button>
      </div>
    {:else}
      <form class="token" onsubmit={(e) => { e.preventDefault(); saveToken(); }}>
        <label for="gh-token">Personal access token</label>
        <input id="gh-token" type="password" autocomplete="off" placeholder="ghp_… or github_pat_…" bind:value={token} />
        <small>
          <button type="button" class="link" onclick={() => openExternal(TOKEN_URL)}>Create a token on GitHub</button>
          with the <code>repo</code> scope (or a fine-grained token with read and write access to Contents and Issues, and Administration to invite people). It is stored only on this computer.
        </small>
        <div class="actions">
          <button class="btn primary" type="submit" disabled={busy || !token.trim()}>Connect</button>
          {#if app.github.deviceFlow}<button type="button" class="link" onclick={() => (useToken = false)}>Back</button>{/if}
        </div>
      </form>
    {/if}
  {:else}
    <div class="row">
      <span>Signed in as <strong>{app.github.login}</strong></span>
      <button class="btn" disabled={busy} onclick={signOut}>Sign out</button>
    </div>

    {#if !app.project}
      <p class="note">Open a project to link it to a repository.</p>
    {:else if app.github.link}
      {@const l = app.github.link}
      <div class="linked">
        <div>
          <button class="repo" title="Open on GitHub" onclick={() => openExternal(`https://github.com/${l.owner}/${l.repo}/tree/${encodeURIComponent(l.branch)}`)}>
            {l.owner}/{l.repo}
          </button>
          <span class="branch">{l.branch}</span>
          <p class="note">Last synced {since(l.syncedAt)}</p>
        </div>
        <button class="btn primary" disabled={app.syncing} onclick={() => collab.syncNow()}>
          {#if app.syncing}<span class="spin light"></span> Syncing…{:else}<Icon name="sync" /> Sync now{/if}
        </button>
      </div>
      {#if app.syncError}<p class="error">{app.syncError}</p>{/if}
      <label class="row">
        <span>Sync automatically<small>Saves your open files and syncs within seconds of a save, and every minute or less otherwise.</small></span>
        <input type="checkbox" checked={l.auto} disabled={busy} onchange={(e) => setAuto(e.currentTarget.checked)} />
      </label>
      <label class="row">
        <span>Live editing<small>See co-authors type and edit the same file together. Your computers connect to each other directly, encrypted, or through a public relay that can't read the text.</small></span>
        <input type="checkbox" checked={app.settings.liveEditing} disabled={!l.auto} onchange={(e) => app.updateSettings({ liveEditing: e.currentTarget.checked })} />
      </label>
      {#if l.auto && app.settings.liveEditing && sharing.error}<p class="error">{sharing.error}</p>{/if}
      <p class="note">Edits to different lines are combined. If you and a co-author change the same lines, you choose what to keep. Build output and LaTeX auxiliary files are never uploaded.</p>
      <div class="row"><span>Stop syncing this project</span><button class="btn" disabled={busy} onclick={unlink}>Unlink</button></div>
    {:else}
      <h3>Link {app.project.name} to a repository</h3>
      {#if picked}
        <div class="pick">
          <p><strong>{picked.fullName}</strong>{picked.private ? " (private)" : ""}</p>
          <label class="row"><span>Branch</span><input bind:value={branch} /></label>
          <p class="note">The first sync merges both sides: files only in the project go up, files only in the repository come down. After that the project keeps itself in sync; you can turn that off here.</p>
          <div class="actions">
            <button class="btn primary" disabled={busy} onclick={() => link(picked!.owner, picked!.name, branch)}>Link and sync</button>
            <button class="link" onclick={() => (picked = null)}>Choose another</button>
          </div>
        </div>
      {:else}
        <div class="search">
          <input placeholder="Search your repositories" bind:value={query} />
          <button class="btn" title="Reload" disabled={busy} onclick={loadRepos}><Icon name="refresh" /></button>
        </div>
        <ul class="repos">
          {#each shown as r (r.fullName)}
            <li><button onclick={() => pick(r)}><span>{r.fullName}</span>{#if r.private}<em>private</em>{/if}</button></li>
          {:else}
            <li class="empty">{busy ? "Loading…" : repos?.length ? "No match" : "No repositories you can push to yet."}</li>
          {/each}
        </ul>
        <h3>Or create a new one</h3>
        <form class="create" onsubmit={(e) => { e.preventDefault(); create(); }}>
          <input bind:value={newName} aria-label="Repository name" />
          <label><input type="checkbox" bind:checked={newPrivate} /> Private</label>
          <button class="btn primary" type="submit" disabled={busy || !newName.trim()}>Create and sync</button>
        </form>
      {/if}
    {/if}
  {/if}

  {#if error}<p class="error">{error}</p>{/if}
</Sheet>

<style>
  .lead { color: var(--ink-soft); margin: 0 0 14px; line-height: 1.5; }
  h3 { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-faint); font-weight: 500; margin: 18px 0 6px; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 8px 0; border-top: 1px solid var(--rule); }
  .row:first-child { border-top: 0; }
  .row small { display: block; font-size: 12px; color: var(--ink-faint); max-width: 400px; }
  .actions { display: flex; align-items: center; gap: 12px; margin-top: 10px; }
  .link { color: var(--accent); padding: 0; background: none; border: 0; font: inherit; cursor: pointer; }
  .link:hover { text-decoration: underline; }
  .note { font-size: 12px; color: var(--ink-faint); margin: 4px 0 8px; line-height: 1.45; }
  code { font: 11px var(--font-mono); }
  input:not([type="checkbox"]) { font: inherit; color: var(--ink); background: var(--paper); border: 1px solid var(--rule); border-radius: 6px; padding: 6px 8px; }
  input[type="checkbox"] { accent-color: var(--accent); }
  .token { display: flex; flex-direction: column; gap: 6px; }
  .token label { color: var(--ink-soft); }
  .token small { font-size: 12px; color: var(--ink-faint); line-height: 1.45; }
  .device { padding: 14px; border: 1px solid var(--rule); border-radius: 10px; background: var(--paper); }
  .device p { margin: 0 0 8px; color: var(--ink-soft); }
  .code { font: 600 26px var(--font-mono); letter-spacing: 0.12em; padding: 6px 12px; border: 1px dashed var(--accent); border-radius: 8px; color: var(--ink); background: var(--paper-raised); }
  .wait { display: inline-flex; align-items: center; gap: 8px; color: var(--ink-faint); font-size: 12.5px; }
  .linked { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px; margin: 6px 0 8px; border: 1px solid var(--rule); border-radius: 10px; background: var(--paper); }
  .linked .note { margin: 4px 0 0; }
  .repo { font: 600 15px var(--font-display); padding: 0; background: none; border: 0; color: var(--ink); cursor: pointer; }
  .repo:hover { color: var(--accent); }
  .branch { margin-left: 8px; font: 11.5px var(--font-mono); padding: 1px 6px; border-radius: 5px; background: var(--accent-soft); color: var(--accent); }
  .search { display: flex; gap: 6px; }
  .search input { flex: 1; }
  .repos { list-style: none; margin: 8px 0 0; padding: 0; max-height: 220px; overflow: auto; border: 1px solid var(--rule); border-radius: 8px; }
  .repos li + li { border-top: 1px solid var(--rule); }
  .repos button { width: 100%; display: flex; justify-content: space-between; align-items: center; padding: 8px 10px; text-align: left; background: none; border: 0; color: var(--ink); font: inherit; cursor: pointer; }
  .repos button:hover { background: var(--paper-sunk); }
  .repos em { font-style: normal; font-size: 11px; color: var(--ink-faint); }
  .repos .empty { padding: 10px; color: var(--ink-faint); }
  .pick p { margin: 0 0 6px; }
  .create { display: flex; align-items: center; gap: 10px; }
  .create input:not([type="checkbox"]) { flex: 1; }
  .create label { display: flex; align-items: center; gap: 4px; color: var(--ink-soft); white-space: nowrap; }
  .error { margin: 12px 0 0; padding: 8px 10px; border-radius: 8px; background: rgb(220 60 60 / 0.1); color: #c0392b; font-size: 12.5px; }
  .spin { width: 12px; height: 12px; border: 2px solid var(--accent-soft); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; display: inline-block; }
  .spin.light { border-color: rgb(255 255 255 / 0.35); border-top-color: white; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
