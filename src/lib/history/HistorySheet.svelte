<script lang="ts">
  // Every version of the project on GitHub: who changed what, and a way back.
  import Avatar from "../components/Avatar.svelte";
  import Icon from "../components/Icon.svelte";
  import Sheet from "../components/Sheet.svelte";
  import { api, confirmAction, type Difference, type Version } from "../api";
  import { collab } from "../collab.svelte";
  import { app } from "../store.svelte";
  import DiffView from "./DiffView.svelte";

  let { open = $bindable(false), onGitHub }: { open?: boolean; onGitHub: () => void } = $props();

  let versions = $state.raw<Version[]>([]);
  let page = 0;
  let more = $state(false);
  let picked = $state.raw<Version | null>(null);
  /** Compare with the version before it, or with the project as it is now. */
  let since = $state<"before" | "now">("before");
  let files = $state.raw<Difference[] | null>(null);
  let file = $state.raw<Difference | null>(null);
  let texts = $state.raw<{ before: string; after: string } | "binary" | null>(null);
  let error = $state("");
  let busy = $state(false);

  const linked = $derived(!!app.github.link && !!app.github.login);

  $effect(() => {
    if (open && linked) start();
  });

  async function start() {
    [versions, page, picked, files, file, error, since] = [[], 0, null, null, null, "", "before"];
    await load();
    if (versions[0]) await pick(versions[0]);
  }
  async function load() {
    try {
      const next = await api.history(page + 1);
      page++;
      versions = [...versions, ...next.filter((v) => v.title !== "Update suggested changes")];
      more = next.length === 50;
    } catch (e) {
      error = String(e);
    }
  }

  // Answers for something picked earlier are dropped.
  let asked = 0;
  async function pick(v: Version, against = since) {
    const n = ++asked;
    [picked, since, files, file, texts, error] = [v, against, null, null, null, ""];
    try {
      if (against === "now") await app.saveAll();
      const list = against === "now" ? await api.sinceVersion(v.sha) : await api.versionChanges(v.sha, v.parent);
      if (n !== asked) return;
      files = list;
      if (list.length) await show(list.find((d) => d.path.endsWith(".tex")) ?? list[0]);
    } catch (e) {
      if (n === asked) error = String(e);
    }
  }
  async function show(d: Difference) {
    const n = ++asked;
    [file, texts, error] = [d, null, ""];
    try {
      const old = d.before ? await api.blobText(d.before) : "";
      const now = !d.after ? "" : since === "now" ? await app.textOf(d.path).catch(() => null) : await api.blobText(d.after);
      const plain = (t: string) => t.replace(/\r\n?/g, "\n");
      if (n === asked) texts = old === null || now === null ? "binary" : { before: plain(old), after: plain(now) };
    } catch (e) {
      if (n === asked) error = String(e);
    }
  }

  async function restore(only?: string) {
    const v = picked!;
    busy = true;
    error = "";
    try {
      await app.saveAll();
      const list = (await api.sinceVersion(v.sha)).filter((d) => !only || d.path === only);
      if (!list.length) return app.notify(only ? `${only} is the same as in that version` : "The project is the same as that version");
      const gone = list.filter((d) => !d.before).length;
      const count = (n: number) => `${n} file${n === 1 ? "" : "s"}`;
      const what = only ? `Bring ${only} back to how it was ${when(v.at)}?` : `Bring the whole project back to how it was ${when(v.at)}? This changes ${count(list.length - gone)}${gone ? ` and deletes ${count(gone)} added since` : ""}.`;
      if (!(await confirmAction(`${what} Today's version stays in the history.`))) return;
      await app.restore(list);
      app.notify(only ? `${only} is back to how it was` : "The project is back to how it was");
      open = false;
      collab.soon();
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }

  const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
</script>

<Sheet title="History" bind:open width={1080}>
  {#if !linked}
    <p class="note">Every version is kept in the project's GitHub repository, with who changed what. Connect the project to see its history here.</p>
    <button class="btn primary" onclick={() => { open = false; onGitHub(); }}>Connect GitHub</button>
  {:else}
    <div class="panes">
      <div class="versions">
        {#each versions as v, i (v.sha)}
          {#if i === 0 || day(versions[i - 1].at) !== day(v.at)}<h3>{day(v.at)}</h3>{/if}
          <button class="version" class:on={picked === v} aria-pressed={picked === v} onclick={() => pick(v)}>
            <span class="line"><time>{time(v.at)}</time> <span class="title">{v.title}</span></span>
            <span class="people">{#each v.people as p (p)}<Avatar login={p} size={16} />{/each}<span>{v.people.join(", ")}</span></span>
          </button>
        {:else}
          {#if !error}<p class="note">Loading…</p>{/if}
        {/each}
        {#if more}<button class="btn" onclick={load}>Older versions</button>{/if}
      </div>
      <div class="detail">
        {#if picked}
          <div class="bar">
            <div class="against" role="group" aria-label="Compare">
              <button class:on={since === "before"} aria-pressed={since === "before"} onclick={() => pick(picked!, "before")}>What changed then</button>
              <button class:on={since === "now"} aria-pressed={since === "now"} onclick={() => pick(picked!, "now")}>What changed since</button>
            </div>
            <span class="grow"></span>
            {#if app.canEdit}
              {#if file?.before && since === "now" || file?.after && since === "before"}<button class="btn" disabled={busy} onclick={() => restore(file!.path)}><Icon name="back" size={13} /> Restore this file</button>{/if}
              <button class="btn" disabled={busy} onclick={() => restore()}>Restore project</button>
            {/if}
          </div>
          {#if files?.length}
            <div class="files">
              {#each files as d (d.path)}
                <button class:on={file === d} aria-pressed={file === d} onclick={() => show(d)}>{d.path}{#if !d.before}<em>new</em>{:else if !d.after}<em>deleted</em>{/if}</button>
              {/each}
            </div>
          {/if}
          <div class="text">
            {#if error}<p class="error">{error}</p>
            {:else if files && !files.length}<p class="note">{since === "now" ? "Nothing has changed since this version." : "No files changed in this version."}</p>
            {:else if texts === "binary"}<p class="note">This file isn't text, so its changes can't be shown.</p>
            {:else if texts}<DiffView before={texts.before} after={texts.after} />
            {:else}<p class="note">Loading…</p>{/if}
          </div>
        {:else if error}<p class="error">{error}</p>{/if}
      </div>
    </div>
  {/if}
</Sheet>

<style>
  .panes { display: grid; grid-template-columns: 270px 1fr; gap: 16px; height: min(640px, 68vh); }
  .versions { overflow: auto; padding-right: 8px; border-right: 1px solid var(--rule); }
  h3 { margin: 12px 0 4px; font: 500 12px var(--font-ui); color: var(--ink-faint); }
  h3:first-child { margin-top: 0; }
  .version { display: grid; gap: 4px; width: 100%; padding: 7px 9px; border-radius: 8px; text-align: left; }
  .version:hover { background: var(--paper-sunk); }
  .version.on { background: var(--accent-soft); }
  .line { display: flex; gap: 7px; min-width: 0; }
  time { flex: none; color: var(--ink-faint); font-variant-numeric: tabular-nums; }
  .title, .people span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .people { display: flex; align-items: center; gap: 4px; min-width: 0; font-size: 12px; color: var(--ink-soft); }
  .detail { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .bar { display: flex; align-items: center; gap: 8px; }
  .grow { flex: 1; }
  .against { display: flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--paper-sunk); }
  .against button { padding: 3px 10px; border-radius: 6px; color: var(--ink-faint); font-size: 12.5px; }
  .against .on { background: var(--paper-raised); color: var(--ink); box-shadow: 0 1px 2px rgb(0 0 0 / 0.1); }
  .files { flex: none; display: flex; flex-wrap: wrap; gap: 4px; margin-top: 10px; max-height: 84px; overflow: auto; }
  .files button { padding: 3px 9px; border: 1px solid var(--rule); border-radius: 7px; font-size: 12.5px; }
  .files button.on { border-color: var(--accent); color: var(--accent); }
  em { margin-left: 5px; color: var(--ink-faint); }
  .text { flex: 1; min-height: 0; margin-top: 10px; border: 1px solid var(--rule); border-radius: 9px; overflow: hidden; }
  .note { color: var(--ink-faint); line-height: 1.5; padding: 0 12px; }
  .error { color: var(--danger); padding: 0 12px; }
  .btn:disabled { opacity: 0.5; }
</style>
