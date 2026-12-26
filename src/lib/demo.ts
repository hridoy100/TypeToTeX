// In-memory stand-in for the Rust backend, used only outside the desktop app.
import type { Entry, Person, Thread } from "./api";

const files = new Map<string, string>([
  ["main.tex", String.raw`\documentclass[11pt]{article}
\usepackage{amsmath}
\title{Light Through a Prism}
\author{TypeToTeX demo}
\begin{document}
\maketitle

\section{Introduction}
White light splits into colours when it passes through glass.
This note gives the rule that explains why.

\section{Refraction}\label{sec:refraction}
Each colour bends by a slightly different angle, set by the
refractive index $n$ of the glass:
\begin{equation}
  n_1 \sin\theta_1 = n_2 \sin\theta_2
\end{equation}
Blue light has a larger $n$ than red light, so it bends more.

\input{chapters/method}

\end{document}
`],
  ["chapters/method.tex", String.raw`\section{Measurement}
We measured the angle for six colours, using the rule from
Section~\ref{sec:refraction}.
`],
  ["figures/prism.svg", `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300"><rect width="480" height="300" fill="#fff"/><path d="M240 40 360 250H120z" fill="#dbeafe" stroke="#1e3a8a" stroke-width="3"/><path d="M20 170 190 150" stroke="#111" stroke-width="4"/>${["#ef4444","#f97316","#eab308","#22c55e","#3b82f6","#8b5cf6"].map((c, i) => `<path d="M290 150 470 ${170 + i * 18}" stroke="${c}" stroke-width="4"/>`).join("")}</svg>`],
  ["figures/spectrum.pdf", ""],
  ["refs.bib", "@book{knuth1984,\n  title={The TeXbook},\n  author={Knuth, Donald},\n  year={1984}\n}\n"],
]);
const dirs = new Set<string>(["chapters", "figures"]);

function buildTree(prefix = ""): Entry[] {
  const level = prefix ? prefix + "/" : "";
  const out: Entry[] = [];
  for (const d of dirs) {
    if (d.startsWith(level) && !d.slice(level.length).includes("/")) {
      out.push({ name: d.slice(level.length), path: d, isDir: true, children: buildTree(d) });
    }
  }
  for (const f of files.keys()) {
    if (f.startsWith(level) && !f.slice(level.length).includes("/")) {
      out.push({ name: f.slice(level.length), path: f, isDir: false });
    }
  }
  return out.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
}

let settings = { recentProjects: ["/demo/thesis", "/demo/paper-draft"], theme: "white", editorFontSize: 14, wordWrap: true, compileOnSave: true, livePreview: false, compileMode: "full", editorTheme: "typetotex", layout: "side", split: 0.5, pdfDark: true, swapPanes: false, soundTyping: false, soundKeyboard: "clicky", soundSuccess: false, soundError: false, soundMilestones: false, soundVolume: 0.6, readVoice: "", readSpeed: 1, readAnswers: false, wordHints: true, ai: {} };

type Hook = (cmd: string, args: Record<string, any>, files: Map<string, string>) => Promise<unknown>;

const gh: { login: string | null; link: { owner: string; repo: string; branch: string; commit: string | null; syncedAt: number | null; auto: boolean; role: string } | null; repos: Array<Record<string, unknown>> } = {
  login: null,
  link: null,
  repos: [
    { owner: "octocat", name: "thesis", fullName: "octocat/thesis", private: true, defaultBranch: "main", htmlUrl: "https://github.com/octocat/thesis", canPush: true },
    { owner: "octocat", name: "paper-2026", fullName: "octocat/paper-2026", private: false, defaultBranch: "main", htmlUrl: "https://github.com/octocat/paper-2026", canPush: true },
    { owner: "lab", name: "group-notes", fullName: "lab/group-notes", private: true, defaultBranch: "master", htmlUrl: "https://github.com/lab/group-notes", canPush: true },
  ],
};

// Pretend co-authors, so sharing and review can be tried in the browser.
let people: Person[] = [
  { login: "octocat", role: "edit", admin: true, invitation: null },
  { login: "ada-l", role: "edit", admin: false, invitation: null },
  { login: "prof-curie", role: "comment", admin: false, invitation: null },
];
const threads: Thread[] = [{
  number: 1, resolved: false, url: "https://github.com/octocat/thesis/issues/1", author: "prof-curie", at: new Date(Date.now() - 42 * 60000).toISOString(),
  anchor: { path: "main.tex", line: 15, quote: "refractive index $n$ of the glass", before: "", after: "" },
  body: "Say which glass this is. The index differs a lot between types.",
  replies: { 1: { author: "ada-l", body: "It was BK7. I'll add it here.", at: new Date(Date.now() - 12 * 60000).toISOString() } },
}];

function demoCollab(cmd: string, a: Record<string, any>): unknown {
  const now = new Date().toISOString();
  const me = gh.login ?? "octocat";
  switch (cmd) {
    case "set_auto": gh.link = { ...gh.link!, auto: a.auto }; return;
    case "team": return { people: [...people], canManage: true, org: false, private: true };
    case "invite": people.push({ login: a.login, role: a.role, admin: false, invitation: Date.now() }); return;
    case "set_role": people = people.map((p) => (p.login === a.login ? { ...p, role: a.role } : p)); return;
    case "remove_person": people = people.filter((p) => p.login !== a.login); return;
    case "invitations": return [];
    case "accept_invitation": case "announce": case "leave": return;
    case "join": gh.link = { owner: a.owner, repo: a.repo, branch: a.branch, commit: null, syncedAt: null, auto: true, role: "edit" }; return `/demo/${a.repo}`;
    case "peers": return { peers: [{ login: "ada-l", file: "chapters/method.tex", at: now }], now };
    case "history": return a.page > 1 ? [] : [
      { sha: "4f2c9e1", parent: "a1", title: "Update chapters/method.tex", people: ["ada-l", me], at: now },
      { sha: "a1", parent: null, title: "Upload from TypeToTeX", people: [me], at: "2026-01-04T09:12:00Z" }];
    case "version_changes": case "since_version": return [{ path: "chapters/method.tex", before: "old", after: "new" }];
    case "blob_text": return a.id === "old" ? "We measured the angle by hand.\n" : "We measured the angle with a laser.\n";
    case "bases": case "live_states": return {};
    case "comments": case "saved_comments": return structuredClone(threads);
    case "comment": threads.push({ number: threads.length + 1, anchor: a.anchor, author: me, body: a.body, at: now, resolved: false, url: "https://github.com", replies: {} }); return structuredClone(threads);
    case "reply": threads.find((t) => t.number === a.number)!.replies[Date.now()] = { author: me, body: a.body, at: now }; return structuredClone(threads);
    case "set_resolved": threads.find((t) => t.number === a.number)!.resolved = a.resolved; return structuredClone(threads);
  }
  throw `unknown command ${cmd}`;
}

export async function demoBackend<T>(cmd: string, a: Record<string, any>): Promise<T> {
  const r = (v: unknown) => v as T;
  // Recording scripts can plug in a real compiler here; returning undefined falls through.
  const hook = (globalThis as { __typetotexDemoHook?: Hook }).__typetotexDemoHook;
  if (hook) {
    const answer = await hook(cmd, a, files);
    if (answer !== undefined) return r(answer);
  }
  switch (cmd) {
    case "open_project": return r({ root: a.path, name: a.path.split("/").pop(), tree: buildTree(), config: { mainFile: null, engine: null } });
    case "save_project_config": return r(undefined);
    case "toolchain_status": return r({
      distribution: "TeX Live 2025", ready: true, os: "macos",
      tools: [
        { name: "pdflatex", purpose: "Compiles documents (the default engine)", required: true, path: "/Library/TeX/texbin/pdflatex" },
        { name: "latexmk", purpose: "Reruns LaTeX and bibliography tools as needed", required: false, path: "/Library/TeX/texbin/latexmk" },
        { name: "synctex", purpose: "Jumps between the source and the PDF", required: false, path: "/Library/TeX/texbin/synctex" },
        { name: "xelatex", purpose: "Engine for system fonts and Unicode", required: false, path: "/Library/TeX/texbin/xelatex" },
        { name: "lualatex", purpose: "Engine with Lua scripting and system fonts", required: false, path: null },
        { name: "biber", purpose: "Bibliographies with biblatex", required: false, path: null },
        { name: "bibtex", purpose: "Bibliographies with natbib and classic styles", required: false, path: "/Library/TeX/texbin/bibtex" },
        { name: "perl", purpose: "Needed by latexmk", required: false, path: "/usr/bin/perl" },
      ],
    });
    case "list_templates": return r([
      { id: "blank", name: "Blank", description: "A single empty document" },
      { id: "article", name: "Article", description: "Paper with abstract, sections, equations and a bibliography" },
      { id: "thesis", name: "Thesis", description: "Report with title page, contents and one file per chapter" },
      { id: "slides", name: "Slides", description: "Beamer presentation with sections and overlays" },
    ]);
    case "create_project": return r(`${a.parent}/${a.name}`);
    case "project_tree": return r(buildTree());
    case "read_file":
      if (!files.has(a.path)) throw `${a.path} was not found`;
      return r(files.get(a.path));
    case "write_file": files.set(a.path, a.contents); return r(undefined);
    case "save_file": files.set(a.path, a.contents); return r(true);
    case "merge_text": return r([{ kind: "conflict", mine: a.mine, theirs: a.theirs }]);
    case "collab": return r(demoCollab(a.cmd, a.args));
    case "create_entry":
      if (files.has(a.path) || dirs.has(a.path)) throw `${a.path} already exists`;
      a.isDir ? dirs.add(a.path) : files.set(a.path, "");
      return r(undefined);
    case "rename_entry":
      for (const [k, v] of [...files]) if (k === a.from || k.startsWith(a.from + "/")) { files.delete(k); files.set(a.to + k.slice(a.from.length), v); }
      for (const d of [...dirs]) if (d === a.from || d.startsWith(a.from + "/")) { dirs.delete(d); dirs.add(a.to + d.slice(a.from.length)); }
      return r(undefined);
    case "delete_entry":
      for (const k of [...files.keys()]) if (k === a.path || k.startsWith(a.path + "/")) files.delete(k);
      for (const d of [...dirs]) if (d === a.path || d.startsWith(a.path + "/")) dirs.delete(d);
      return r(undefined);
    case "compile": {
      await new Promise((ok) => setTimeout(ok, 600));
      const source = files.get(a.mainFile) ?? "";
      const brokenLine = source.split("\n").findIndex((l) => l.includes("\\nosuch")) + 1;
      const broken = brokenLine > 0;
      return r({
        ok: !broken,
        engine: "pdflatex",
        pdf: ".typetotex/build/main.pdf",
        durationMs: { full: 612, fast: 240, draft: 180, part: 95 }[a.mode as string] ?? 612,
        cancelled: false,
        mode: a.mode ?? "full",
        part: a.mode === "part" ? a.file : null,
        log: "This is pdfTeX (demo log)",
        diagnostics: [
          ...(broken ? [{ severity: "error", file: a.mainFile, line: brokenLine, message: "Undefined control sequence. (near \"\\nosuch\")" }] : []),
          { severity: "warning", file: "chapters/method.tex", line: 2, message: "Reference `fig:prism' on page 1 undefined" },
          { severity: "info", file: "main.tex", line: 13, message: "Overfull \\hbox (4.2pt too wide)" },
        ],
      });
    }
    case "sync_to_pdf": return r({ page: 1, x: 140, y: a.file.includes("method") ? 342 : 258, width: 330, height: 14 });
    case "sync_to_source": return r({ file: a.y > 330 ? "chapters/method.tex" : "main.tex", line: a.y > 330 ? 2 : 12 });
    case "project_index": {
      const labels = [...files].flatMap(([file, text]) => [...text.matchAll(/\\label\{([^}]+)\}/g)].map((m) => ({ key: m[1], file, line: 1 })));
      const macros = [...files].flatMap(([file, text]) => [...text.matchAll(/\\newcommand\{?\\([A-Za-z]+)\}?(?:\[(\d)\])?/g)].map((m) => ({ name: m[1], args: Number(m[2] ?? 0), file })));
      return r({ labels, citations: [{ key: "knuth1984", title: "The TeXbook" }], macros, environments: [] });
    }
    case "import_files": throw "Dropping files works in the desktop app";
    case "cancel_compile": case "live_stop": return r(undefined);
    // Knows one mistake, \nosuch, as "compile" does.
    case "live_preview": {
      await new Promise((ok) => setTimeout(ok, 120));
      const { mainFile, texts } = a.request;
      const line = ((texts[mainFile] ?? files.get(mainFile) ?? "") as string).split("\n").findIndex((l) => l.includes("\\nosuch")) + 1;
      return r({ shown: true, held: line > 0, stopped: false, pdf: ".typetotex/live/1/main.pdf", slices: [], unsettled: false, log: line ? `./${mainFile}:${line}: Undefined control sequence.\nl.${line} \\nosuch\n` : "", dir: "/demo", engine: "pdflatex", durationMs: 120 });
    }
    case "tex_sources": return r({ files: [...files.keys()], texts: Object.fromEntries([...files].filter(([f]) => f.endsWith(".tex"))) });
    case "write_binary": files.set(a.path, ""); return r(undefined);
    // Knows one mistake, \nosuch, as "compile" does.
    case "trial": {
      const source: string = a.document ?? a.overrides[a.mainFile] ?? files.get(a.mainFile) ?? "";
      const line = source.split("\n").findIndex((l) => l.includes("\\nosuch")) + 1;
      return r({ log: line ? `./${a.mainFile}:${line}: Undefined control sequence.\nl.${line} \\nosuch\n` : "", pdf: "trial.pdf", dir: "/demo", endless: false });
    }
    case "clean_build": return r(undefined);
    case "read_binary": {
      if (String(a.path).endsWith(".svg")) return r(new TextEncoder().encode(files.get(a.path) ?? "").buffer);
      const { default: url } = await import("./demo-assets/sample.pdf?url");
      return r(await (await fetch(url)).arrayBuffer());
    }
    case "get_settings": return r(settings);
    case "save_settings": settings = a.settings; return r(undefined);
    // A pretend GitHub account, so the sync sheet can be tried in the browser.
    case "github_status": return r({ login: gh.login, deviceFlow: true, link: gh.link });
    case "github_start_login": return r({ deviceCode: "demo", userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device", interval: 5, expiresIn: 900 });
    case "github_finish_login": await new Promise((done) => setTimeout(done, 2500)); gh.login = "octocat"; return r(gh.login);
    case "github_use_token": gh.login = "octocat"; return r(gh.login);
    case "github_sign_out": gh.login = null; return r(undefined);
    case "github_repos": return r(gh.repos);
    case "github_create_repo": {
      const repo = { owner: "octocat", name: a.name, fullName: `octocat/${a.name}`, private: a.private, defaultBranch: "main", htmlUrl: `https://github.com/octocat/${a.name}`, canPush: true };
      gh.repos.unshift(repo);
      return r(repo);
    }
    case "github_link": gh.link = { owner: a.owner, repo: a.repo, branch: a.branch, commit: null, syncedAt: null, auto: true, role: "edit" }; return r(gh.link);
    case "github_unlink": gh.link = null; return r(undefined);
    case "github_sync": {
      await new Promise((done) => setTimeout(done, 900));
      const first = !gh.link!.commit;
      gh.link = { ...gh.link!, commit: "4f2c9e1", syncedAt: Math.floor(Date.now() / 1000) };
      return r({ uploaded: first ? [...files.keys()] : [], downloaded: [], deletedRemote: [], deletedLocal: [], merged: [], conflicts: [], unsettled: [], setAside: [], commit: "4f2c9e1" });
    }
  }
  throw `unknown command ${cmd}`;
}
