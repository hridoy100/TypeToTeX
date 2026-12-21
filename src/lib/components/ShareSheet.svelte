<script lang="ts">
  // Who works on this project, and what each of them may do.
  import Sheet from "./Sheet.svelte";
  import Avatar from "./Avatar.svelte";
  import { api, confirmAction, type Person, type Role, type Team } from "../api";
  import { collab } from "../collab.svelte";
  import { app } from "../store.svelte";

  let { open = $bindable(false), onGitHub }: { open?: boolean; onGitHub: () => void } = $props();

  const ROLES: Array<{ id: Role; name: string; detail: string }> = [
    { id: "edit", name: "Can edit", detail: "Change files and comment" },
    { id: "comment", name: "Can comment", detail: "Read, compile and comment, but not change files" },
    { id: "view", name: "Can view", detail: "Read and compile only" },
  ];
  const roleName = (r: Role) => ROLES.find((x) => x.id === r)!.name;

  let team = $state<Team | null>(null);
  let login = $state("");
  let role = $state<Role>("edit");
  let busy = $state(false);
  let error = $state("");

  $effect(() => {
    if (open && collab.connected) load();
  });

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

  function load() {
    team = null;
    return guard(async () => {
      team = await api.team();
    });
  }

  function invite() {
    const name = login.trim().replace(/^@/, "");
    if (!name) return;
    return guard(async () => {
      await api.invite(name, role);
      login = "";
      app.notify(`Invited ${name}`);
      team = await api.team();
    });
  }

  function change(p: Person, to: Role) {
    return guard(async () => {
      try {
        await api.setRole(p.login, to);
      } finally {
        team = await api.team();
      }
    });
  }

  async function remove(p: Person) {
    const question = p.invitation ? `Cancel the invitation for ${p.login}?` : `Remove ${p.login} from this project? They keep the copy already on their computer.`;
    if (!(await confirmAction(question))) return;
    await guard(async () => {
      await api.removePerson(p.login, p.invitation);
      team = await api.team();
    });
  }
</script>

<Sheet title="Share" bind:open width={540}>
  {#if !collab.connected}
    <p class="lead">To work with others, connect this project to a GitHub repository. Then invite people by their GitHub username; everyone's changes and comments sync by themselves.</p>
    <button class="btn primary" onclick={() => { open = false; onGitHub(); }}>Connect to GitHub</button>
  {:else}
    {#if team?.canManage}
      <form onsubmit={(e) => { e.preventDefault(); invite(); }}>
        <input class="field" placeholder="GitHub username" aria-label="GitHub username" autocomplete="off" spellcheck="false" bind:value={login} />
        <select aria-label="What they can do" bind:value={role}>{#each ROLES as r (r.id)}<option value={r.id}>{r.name}</option>{/each}</select>
        <button class="btn primary" type="submit" disabled={busy || !login.trim()}>Invite</button>
      </form>
      <p class="note">{ROLES.find((r) => r.id === role)!.detail}. GitHub emails them an invitation. They can also accept it in TypeToTeX, under Open a shared project.</p>
    {/if}

    {#if team}
      <ul>
        {#each team.people as p (p.login)}
          <li>
            <Avatar login={p.login} />
            <span class="name">{p.login}{#if p.login.toLowerCase() === app.github.login?.toLowerCase()} <em>you</em>{/if}{#if p.invitation}<small>Invited, not accepted yet</small>{/if}</span>
            {#if p.admin}
              <span class="fixed">Owner</span>
            {:else if team.canManage}
              <select aria-label="What {p.login} can do" disabled={busy} value={p.role} onchange={(e) => change(p, e.currentTarget.value as Role)}>
                {#each ROLES as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
              </select>
              <button class="btn" disabled={busy} onclick={() => remove(p)}>{p.invitation ? "Cancel" : "Remove"}</button>
            {:else}
              <span class="fixed">{roleName(p.role)}</span>
            {/if}
          </li>
        {/each}
      </ul>
      {#if team.canManage && !team.org}
        <p class="note">TypeToTeX keeps people to “Can comment” and “Can view”. On a personal repository GitHub itself gives every collaborator write access, so someone could still change files outside TypeToTeX, with Git or on github.com. In an organization's repository, GitHub enforces it too.</p>
      {/if}
      {#if !team.private}<p class="note">This repository is public: anyone can read the project and its comments on GitHub.</p>{/if}
      {#if !team.canManage}<p class="note">Only the repository's owner or an admin can invite people and change roles.</p>{/if}
    {:else if busy}
      <p class="note">Loading…</p>
    {/if}
  {/if}
  {#if error}<p class="error">{error}</p>{/if}
</Sheet>

<style>
  .lead { color: var(--ink-soft); line-height: 1.5; margin: 0 0 14px; }
  form { display: flex; gap: 8px; align-items: center; }
  select { font: inherit; color: var(--ink); background: var(--paper-raised); border: 1px solid var(--rule); border-radius: 6px; padding: 4px 6px; }
  ul { list-style: none; margin: 12px 0; padding: 0; }
  li { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--rule); }
  .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .name em { margin-left: 5px; font-style: normal; color: var(--ink-faint); }
  .name small { display: block; font-size: 11.5px; color: var(--ink-faint); }
  .fixed { color: var(--ink-faint); }
  .note { font-size: 12px; color: var(--ink-faint); line-height: 1.45; margin: 8px 0; }
  .error { color: var(--danger); line-height: 1.45; }
  .btn:disabled { opacity: 0.5; cursor: default; }
</style>
