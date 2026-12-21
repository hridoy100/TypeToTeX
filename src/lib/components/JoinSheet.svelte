<script lang="ts">
  // Open a project someone shared: accept the invitation, pick a folder, download, open.
  import Sheet from "./Sheet.svelte";
  import { api, pickFolder, type Invitation, type RepoInfo } from "../api";
  import { app } from "../store.svelte";

  let { open = $bindable(false), onGitHub }: { open?: boolean; onGitHub: () => void } = $props();

  let invitations = $state<Invitation[]>([]);
  let repos = $state<RepoInfo[]>([]);
  let query = $state("");
  let busy = $state("");
  let error = $state("");
  const shown = $derived(repos.filter((r) => r.fullName.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 50));

  $effect(() => {
    if (open && app.github.login) guard("Loading…", load);
  });

  async function guard(what: string, work: () => Promise<void>) {
    busy = what;
    error = "";
    try {
      await work();
    } catch (e) {
      error = String(e);
    } finally {
      busy = "";
    }
  }

  async function load() {
    [repos, invitations] = await Promise.all([api.githubRepos(), api.invitations().catch(() => [])]);
  }

  const accept = (i: Invitation) =>
    guard("Accepting…", async () => {
      await api.acceptInvitation(i.id);
      query = i.fullName;
      await load();
    });

  const download = (r: RepoInfo) =>
    guard(`Downloading ${r.name}…`, async () => {
      const parent = await pickFolder(`Choose where to put the ${r.name} folder`);
      if (!parent) return;
      const path = await api.join(parent, r.owner, r.name, r.defaultBranch);
      open = false;
      await app.openProject(path);
    });
</script>

<Sheet title="Open a shared project" bind:open width={520}>
  {#if !app.github.login}
    <p class="lead">Sign in to GitHub to see the projects people have shared with you.</p>
    <button class="btn primary" onclick={() => { open = false; onGitHub(); }}>Sign in to GitHub</button>
  {:else}
    {#each invitations as i (i.id)}
      <div class="invite">
        <span><strong>{i.inviter}</strong> invited you to <strong>{i.fullName}</strong></span>
        <button class="btn primary" disabled={!!busy} onclick={() => accept(i)}>Accept</button>
      </div>
    {/each}
    <p class="lead">Pick a repository, then a folder to keep your copy in. It stays in sync while it's open.</p>
    <input class="field" placeholder="Search repositories" aria-label="Search repositories" bind:value={query} />
    <ul>
      {#each shown as r (r.fullName)}
        <li><button disabled={!!busy} onclick={() => download(r)}><span>{r.fullName}</span><em>{r.canPush ? (r.private ? "private" : "") : "read-only"}</em></button></li>
      {:else}
        <li class="empty">{busy || "No repositories found."}</li>
      {/each}
    </ul>
    {#if busy && shown.length}<p class="note">{busy}</p>{/if}
  {/if}
  {#if error}<p class="error">{error}</p>{/if}
</Sheet>

<style>
  .lead { color: var(--ink-soft); line-height: 1.5; margin: 0 0 12px; }
  .invite { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; margin-bottom: 12px; border-radius: 9px; background: var(--accent-soft); }
  ul { list-style: none; margin: 8px 0 0; padding: 0; max-height: 280px; overflow: auto; border: 1px solid var(--rule); border-radius: 8px; }
  li + li { border-top: 1px solid var(--rule); }
  li button { width: 100%; display: flex; justify-content: space-between; padding: 8px 10px; text-align: left; }
  li button:hover:not(:disabled) { background: var(--paper-sunk); }
  li em { font-style: normal; font-size: 11px; color: var(--ink-faint); }
  .empty { padding: 10px; color: var(--ink-faint); }
  .note { font-size: 12px; color: var(--ink-faint); }
  .error { color: var(--danger); line-height: 1.45; }
</style>
