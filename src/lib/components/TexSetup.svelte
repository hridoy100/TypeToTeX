<script lang="ts">
  import Sheet from "./Sheet.svelte";
  import { api, openExternal, type ToolchainStatus } from "../api";

  let { open = $bindable(false) }: { open?: boolean } = $props();

  let status = $state<ToolchainStatus | null>(null);
  let checking = $state(false);
  let copied = $state<string | null>(null);

  async function check() {
    checking = true;
    status = await api.toolchainStatus().catch(() => null);
    checking = false;
  }

  $effect(() => {
    if (open) check();
  });

  interface Step { text: string; command?: string }
  interface Guide { title: string; steps: Step[]; link: { label: string; url: string } }

  const guides: Record<string, Guide[]> = {
    windows: [{
      title: "MiKTeX (recommended on Windows)",
      steps: [
        { text: "Install MiKTeX and Perl from PowerShell:", command: "winget install --id MiKTeX.MiKTeX --exact; winget install --id StrawberryPerl.StrawberryPerl --exact" },
        { text: "Open MiKTeX Console, go to Settings, and set \u201cInstall missing packages\u201d to Always." },
        { text: "Restart TypeToTeX and press Check again." },
      ],
      link: { label: "miktex.org/download", url: "https://miktex.org/download" },
    }],
    macos: [{
      title: "MacTeX",
      steps: [
        { text: "With Homebrew, install the full distribution (about 5 GB):", command: "brew install --cask mactex-no-gui" },
        { text: "Or a smaller one, adding packages later with tlmgr:", command: "brew install --cask basictex && sudo tlmgr update --self && sudo tlmgr install latexmk" },
        { text: "Restart TypeToTeX and press Check again." },
      ],
      link: { label: "tug.org/mactex", url: "https://tug.org/mactex/" },
    }, {
      title: "TinyTeX (no Homebrew or admin rights needed)",
      steps: [
        { text: "Install a small TeX Live into your home folder (no password asked):", command: "curl -sL \"https://tinytex.yihui.org/install-bin-unix.sh\" | sh -s -- \"\" --no-path" },
        { text: "Later, add any package a document asks for:", command: "~/Library/TinyTeX/bin/*/tlmgr install <package>" },
        { text: "Restart TypeToTeX and press Check again. It finds TinyTeX on its own." },
      ],
      link: { label: "yihui.org/tinytex", url: "https://yihui.org/tinytex/" },
    }],
    linux: [{
      title: "TeX Live from your package manager",
      steps: [
        { text: "Debian or Ubuntu:", command: "sudo apt install texlive-latex-extra texlive-fonts-recommended latexmk" },
        { text: "Fedora:", command: "sudo dnf install texlive-scheme-medium latexmk" },
        { text: "Arch:", command: "sudo pacman -S texlive-basic texlive-latexextra texlive-binextra" },
      ],
      link: { label: "tug.org/texlive", url: "https://tug.org/texlive/" },
    }],
  };

  const shown = $derived(guides[status?.os || "linux"] ?? guides.linux);

  async function copy(cmd: string) {
    await navigator.clipboard.writeText(cmd);
    copied = cmd;
    setTimeout(() => copied === cmd && (copied = null), 1500);
  }
</script>

<Sheet title="TeX setup" bind:open width={640}>
  {#if !status}
    <p class="muted">{checking ? "Looking for TeX on this computer…" : "Couldn't check."}</p>
  {:else}
    <div class="banner" class:ok={status.ready}>
      {#if status.ready}
        <strong>Ready to compile.</strong> Found {status.distribution ?? "a TeX distribution"}.
      {:else}
        <strong>No TeX distribution found.</strong> TypeToTeX needs one to turn LaTeX into PDF. It's free; follow the steps below.
      {/if}
    </div>

    <table>
      <tbody>
        {#each status.tools as t (t.name)}
          <tr>
            <td class="mark" class:yes={t.path} class:no={!t.path && t.required}>{t.path ? "✓" : t.required ? "✕" : "–"}</td>
            <td><code>{t.name}</code></td>
            <td class="purpose">{t.purpose}{#if t.path}<span class="path">{t.path}</span>{/if}</td>
          </tr>
        {/each}
      </tbody>
    </table>

    {#if !status.ready || status.tools.some((t) => !t.path)}
      {#each shown as g (g.title)}
        <h3>{status.ready ? "Add missing tools" : "Install"}: {g.title}</h3>
        <ol>
          {#each g.steps as step (step.text)}
            <li>
              {step.text}
              {#if step.command}
                <div class="cmd">
                  <code>{step.command}</code>
                  <button class="btn" onclick={() => copy(step.command!)}>{copied === step.command ? "Copied" : "Copy"}</button>
                </div>
              {/if}
            </li>
          {/each}
        </ol>
        <p class="muted">More options at <button class="link" onclick={() => openExternal(g.link.url)}>{g.link.label}</button>.</p>
      {/each}
    {/if}

    <div class="actions">
      <button class="btn primary" onclick={check} disabled={checking}>{checking ? "Checking…" : "Check again"}</button>
    </div>
  {/if}
</Sheet>

<style>
  .muted { color: var(--ink-faint); }
  .banner { padding: 12px 14px; border-radius: 10px; background: color-mix(in srgb, var(--danger) 10%, transparent); margin-bottom: 14px; }
  .banner.ok { background: color-mix(in srgb, #16a34a 12%, transparent); }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 6px 4px; border-top: 1px solid var(--rule); vertical-align: top; }
  .mark { width: 22px; text-align: center; color: var(--ink-faint); }
  .mark.yes { color: #16a34a; }
  .mark.no { color: var(--danger); }
  code { font: 12px var(--font-mono); }
  .purpose { color: var(--ink-soft); }
  .path { display: block; font: 11px var(--font-mono); color: var(--ink-faint); word-break: break-all; }
  h3 { font: 600 15px var(--font-display); margin: 22px 0 6px; }
  ol { padding-left: 20px; margin: 0; display: grid; gap: 8px; }
  .cmd { display: flex; align-items: center; gap: 8px; margin-top: 4px; background: var(--paper-sunk); border-radius: 8px; padding: 6px 6px 6px 10px; }
  .cmd code { flex: 1; word-break: break-all; }
  .link { color: var(--accent); text-decoration: underline; }
  .actions { display: flex; justify-content: flex-end; margin-top: 18px; }
</style>
