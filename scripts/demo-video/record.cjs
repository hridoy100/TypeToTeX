// Records the TypeToTeX demo video from the browser build of the interface.
//
//   npm run dev -- --port 5179            (in another terminal)
//   node scripts/demo-video/record.cjs <work-dir>
//
// Compiles are real: the demo backend is hooked so latexmk and synctex run on
// this machine. The page gets a drawn cursor, captions and key badges, and the
// script writes events.json (every key, click and compile with its time) so
// soundtrack.py can put a sound on each one.
const { chromium } = require("playwright");
const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const work = path.resolve(process.argv[2] || "/tmp/demo-rec");
const url = process.env.DEMO_URL || "http://localhost:5179/";
// Laid out at 1280x800 and drawn 1.5x (CSS zoom), so the video is a sharp 1920x1200.
const W = 1280, H = 800, ZOOM = 1.5;
const tex = path.join(work, "tex");
fs.mkdirSync(tex, { recursive: true });

// ---------- the demo project ----------
const MAIN = String.raw`\documentclass[11pt]{article}
\usepackage{amsmath}
\usepackage{graphicx}
\title{Light Through a Prism}
\author{A. Student}
\date{}
\begin{document}
\maketitle

\section{Introduction}
White light splits into colours when it passes through glass.

\section{Refraction}\label{sec:refraction}
Each colour bends by a slightly different angle, set by the
refractive index $n$ of the glass:
\begin{equation}\label{eq:snell}
  n_1 \sin\theta_1 = n_2 \sin\theta_2
\end{equation}
Blue light has a larger $n$ than red light, so it bends more.

\section{Measurement}
We measured three colours:
\begin{itemize}
  \item red
  \item green
  \item blue
\end{itemize}

\input{chapters/results}

\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;
const RESULTS = String.raw`\section{Results}
The angles agree with Equation~\eqref{eq:snell} to within one degree.
`;
const BIB = `@book{newton1704,
  title     = {Opticks},
  author    = {Newton, Isaac},
  publisher = {Royal Society},
  year      = {1704}
}
@book{hecht2017,
  title     = {Optics},
  author    = {Hecht, Eugene},
  publisher = {Pearson},
  edition   = {5},
  year      = {2017}
}
`;

// ---------- real LaTeX behind the demo backend ----------
let lastPdf = null;
function compile(files, mainFile, quick) {
  for (const [name, text] of Object.entries(files)) {
    if (name.endsWith(".png")) continue;
    const to = path.join(tex, name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, text);
  }
  fs.mkdirSync(path.join(tex, "figures"), { recursive: true });
  fs.copyFileSync(path.join(work, "spectrum.png"), path.join(tex, "figures/spectrum.png"));
  const started = Date.now();
  const args = quick
    ? ["-interaction=nonstopmode", "-file-line-error", "-synctex=1", "-output-directory=build", `\\PassOptionsToPackage{draft}{graphicx}\\input{${mainFile}}`]
    : ["-pdf", "-g", "-interaction=nonstopmode", "-file-line-error", "-synctex=1", "-outdir=build", mainFile];
  fs.mkdirSync(path.join(tex, "build"), { recursive: true });
  const run = spawnSync(quick ? "pdflatex" : "latexmk", quick ? ["-jobname=main", ...args] : args, { cwd: tex, encoding: "utf8" });
  const log = fs.existsSync(path.join(tex, "build/main.log")) ? fs.readFileSync(path.join(tex, "build/main.log"), "latin1") : run.stdout;
  const diagnostics = [];
  for (const m of log.matchAll(/^\.\/([^:\n]+\.tex):(\d+): (.+)$/gm)) {
    if (!diagnostics.some((d) => d.file === m[1] && d.line === +m[2])) diagnostics.push({ severity: "error", file: m[1], line: +m[2], message: m[3].replace(/\.$/, "") });
  }
  for (const m of log.matchAll(/LaTeX Warning: (.+?) on input line (\d+)\./g)) diagnostics.push({ severity: "warning", file: mainFile, line: +m[2], message: m[1] });
  const pdf = path.join(tex, "build/main.pdf");
  lastPdf = fs.existsSync(pdf) ? fs.readFileSync(pdf) : lastPdf;
  return { ok: !diagnostics.some((d) => d.severity === "error"), diagnostics, durationMs: Date.now() - started, log: log.slice(-4000) };
}
function synctex(args) {
  try { return execFileSync("synctex", args, { cwd: tex, encoding: "utf8" }); } catch { return ""; }
}
const num = (out, key) => { const m = out.match(new RegExp(`^${key}:(-?[\\d.]+)`, "m")); return m ? +m[1] : null; };

// ---------- in-page overlay: cursor, captions, key badges, title cards ----------
const overlay = (ZOOM) => {
  window.open = () => null; // "Open GitHub" would leave the recording
  const css = `
    #demo-cursor{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transform:translate(-3px,-2px);transition:transform .08s}
    #demo-cursor.down{transform:translate(-3px,-2px) scale(.86)}
    .demo-ripple{position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:2.5px solid rgba(99,102,241,.9);z-index:2147483646;pointer-events:none;animation:demo-rip .5s ease-out forwards}
    @keyframes demo-rip{from{transform:scale(.3);opacity:1}to{transform:scale(1.5);opacity:0}}
    #demo-caption{position:fixed;right:22px;bottom:22px;transform:translateY(16px);z-index:2147483645;pointer-events:none;opacity:0;
      font:600 17px/1.25 Inter,system-ui,sans-serif;letter-spacing:-.01em;color:#fff;padding:11px 18px;border-radius:12px;
      background:linear-gradient(135deg,rgba(30,27,75,.92),rgba(67,56,202,.92));box-shadow:0 18px 50px rgba(30,27,75,.35);transition:opacity .35s,transform .35s;white-space:nowrap}
    #demo-caption.on{opacity:1;transform:none}
    #demo-caption small{display:block;font-weight:500;font-size:12.5px;opacity:.78;margin-top:3px}
    #demo-keys{position:fixed;right:22px;bottom:96px;z-index:2147483645;display:flex;gap:6px;pointer-events:none;opacity:0;transition:opacity .2s}
    #demo-keys.on{opacity:1}
    #demo-keys kbd{font:600 15px Inter,system-ui,sans-serif;color:#1e1b4b;background:#fff;border:1px solid #c7c9e8;border-bottom-width:3px;border-radius:9px;padding:7px 12px;box-shadow:0 10px 30px rgba(0,0,0,.18)}
    #demo-card{position:fixed;inset:0;z-index:2147483640;display:grid;place-items:center;text-align:center;opacity:0;pointer-events:none;transition:opacity .6s;
      background:radial-gradient(1200px 700px at 30% 20%,#4338ca 0%,#1e1b4b 55%,#0f0d2e 100%);color:#fff;font-family:Inter,system-ui,sans-serif}
    #demo-card.on{opacity:1}
    #demo-card .logo{font:700 96px/1 Georgia,serif;letter-spacing:-.05em}
    #demo-card .logo sub{font-size:58px;color:#a5b4fc;vertical-align:-14px;margin-left:-4px}
    #demo-card h1{font-size:54px;font-weight:700;letter-spacing:-.03em;margin:22px 0 10px}
    #demo-card p{font-size:23px;opacity:.82;margin:0}
    #demo-card .chips{display:flex;gap:10px;justify-content:center;margin-top:30px}
    .sheet{max-height:calc(86vh / ${ZOOM}) !important} /* vh ignores the CSS zoom */
    #demo-card .chips span{font-size:16px;padding:8px 16px;border-radius:999px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.18)}`;
  const install = () => {
    if (document.getElementById("demo-cursor")) return;
    document.documentElement.style.zoom = String(ZOOM);
    const style = document.createElement("style"); style.textContent = css; document.head.appendChild(style);
    const cur = document.createElement("div"); cur.id = "demo-cursor";
    cur.innerHTML = `<svg viewBox="0 0 26 26" width="26" height="26"><path d="M4 2.5v18.2l4.6-4.4 3 6.9 3.2-1.4-3-6.7h6.4z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
    document.body.appendChild(cur);
    for (const id of ["demo-caption", "demo-keys", "demo-card"]) { const d = document.createElement("div"); d.id = id; document.body.appendChild(d); }
    addEventListener("mousemove", (e) => { cur.style.left = e.clientX / ZOOM + "px"; cur.style.top = e.clientY / ZOOM + "px"; }, true);
    addEventListener("mousedown", (e) => {
      cur.classList.add("down");
      const r = document.createElement("div"); r.className = "demo-ripple"; r.style.left = e.clientX / ZOOM + "px"; r.style.top = e.clientY / ZOOM + "px";
      document.body.appendChild(r); setTimeout(() => r.remove(), 600);
    }, true);
    addEventListener("mouseup", () => cur.classList.remove("down"), true);
  };
  document.readyState === "loading" ? addEventListener("DOMContentLoaded", install) : install();
};

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: W * ZOOM, height: H * ZOOM },
    recordVideo: { dir: work, size: { width: W * ZOOM, height: H * ZOOM } },
    colorScheme: "light",
  });
  const page = await context.newPage();
  const t0 = Date.now();
  const events = [];
  const mark = (type, extra = {}) => events.push({ t: (Date.now() - t0) / 1000, type, ...extra });
  page.on("pageerror", (e) => console.error("page error:", e.message));

  await page.exposeFunction("__demoCompile", (files, mainFile, quick) => {
    const r = compile(files, mainFile, quick);
    mark(r.ok ? "success" : "error");
    return r;
  });
  await page.exposeFunction("__demoPdf", () => (lastPdf ? lastPdf.toString("base64") : null));
  await page.exposeFunction("__demoImage", () => fs.readFileSync(path.join(work, "spectrum.png")).toString("base64"));
  await page.exposeFunction("__demoForward", (file, line) => {
    const out = synctex(["view", "-i", `${line}:0:${path.join(tex, file)}`, "-o", path.join(tex, "build/main.pdf")]);
    const page_ = num(out, "Page"), h = num(out, "h"), v = num(out, "v"), w = num(out, "W"), hh = num(out, "H");
    return page_ ? { page: page_, x: h, y: v - hh, width: w, height: hh } : null;
  });
  await page.exposeFunction("__demoInverse", (p, x, y) => {
    const out = synctex(["edit", "-o", `${p}:${x.toFixed(2)}:${y.toFixed(2)}:${path.join(tex, "build/main.pdf")}`]);
    const input = out.match(/^Input:(.+)$/m), line = num(out, "Line");
    if (!input || !line) return null;
    return { file: path.relative(tex, path.normalize(input[1])), line };
  });

  await page.addInitScript(overlay, ZOOM);
  await page.addInitScript(({ MAIN, RESULTS, BIB, ZOOM }) => {
    const gh = { login: null, link: null, syncs: 0 };
    const repos = [
      { owner: "astudent", name: "prism-notes", fullName: "astudent/prism-notes", private: true, defaultBranch: "main", htmlUrl: "" },
      { owner: "astudent", name: "thesis", fullName: "astudent/thesis", private: true, defaultBranch: "main", htmlUrl: "" },
      { owner: "optics-lab", name: "group-papers", fullName: "optics-lab/group-papers", private: false, defaultBranch: "main", htmlUrl: "" },
    ];
    let seeded = false;
    const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    window.__typetotexDemoHook = async (cmd, a, files) => {
      if (!seeded) {
        seeded = true;
        files.clear();
        files.set("main.tex", MAIN);
        files.set("chapters/results.tex", RESULTS);
        files.set("refs.bib", BIB);
        files.set("figures/spectrum.png", "");
      }
      switch (cmd) {
        case "get_settings": return { recentProjects: ["/Users/astudent/prism-notes", "/Users/astudent/thesis"], theme: "light", editorFontSize: 14, wordWrap: true, compileOnSave: true, compileMode: "full", editorTheme: "typetotex", layout: "side", split: 0.5, pdfDark: true, swapPanes: false };
        case "save_settings": return null;
        case "compile": {
          const quick = a.mode === "draft";
          const r = await window.__demoCompile(Object.fromEntries(files), a.mainFile, quick);
          return { ...r, engine: "pdflatex", pdf: ".typetotex/build/main.pdf", cancelled: false, mode: a.mode ?? "full", part: null };
        }
        case "read_binary": {
          const b64 = a.path.endsWith(".png") ? await window.__demoImage() : await window.__demoPdf();
          return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
        }
        case "sync_to_pdf": return (await window.__demoForward(a.file, a.line)) ?? null;
        // Page clicks come in zoomed pixels under CSS zoom; undo that.
        case "sync_to_source": return (await window.__demoInverse(a.page, a.x / ZOOM, a.y / ZOOM)) ?? null;
        case "project_index": {
          const labels = [...files].flatMap(([file, text]) => [...text.matchAll(/\\label\{([^}]+)\}/g)].map((m) => ({ key: m[1], file, line: 1 })));
          return { labels, citations: [{ key: "newton1704", title: "Opticks" }, { key: "hecht2017", title: "Optics" }], macros: [], environments: [] };
        }
        case "github_status": return { login: gh.login, deviceFlow: true, link: gh.link };
        case "github_start_login": return { deviceCode: "x", userCode: "K7QX-4MPD", verificationUri: "https://github.com/login/device", interval: 5, expiresIn: 900 };
        case "github_finish_login": await wait(2600); gh.login = "astudent"; return gh.login;
        case "github_repos": await wait(300); return repos;
        case "github_link": gh.link = { owner: a.owner, repo: a.repo, branch: a.branch, commit: null, syncedAt: null, auto: false, role: "edit" }; return gh.link;
        case "github_sync": {
          await wait(1100);
          gh.syncs++;
          gh.link = { ...gh.link, commit: "4f2c9e1", syncedAt: Math.floor(Date.now() / 1000) };
          return gh.syncs === 1
            ? { uploaded: [...files.keys()], downloaded: [], deletedRemote: [], deletedLocal: [], merged: [], conflicts: [], setAside: [], commit: "4f2c9e1" }
            : { uploaded: ["main.tex"], downloaded: ["refs.bib"], deletedRemote: [], deletedLocal: [], merged: [], conflicts: [], setAside: [], commit: "9b1d3a7" };
        }
      }
      return undefined;
    };
  }, { MAIN, RESULTS, BIB, ZOOM });

  // ---------- helpers ----------
  const sleep = (ms) => page.waitForTimeout(ms);
  let mouse = { x: (W * ZOOM) / 2, y: (H * ZOOM) / 2 };
  async function moveTo(x, y, ms = 650) {
    const steps = Math.max(8, Math.round(ms / 16));
    const from = { ...mouse };
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; // ease in-out
      await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
      await sleep(ms / steps);
    }
    mouse = { x, y };
  }
  async function center(locator, dx = 0, dy = 0) {
    const b = await locator.boundingBox();
    if (!b) throw new Error("not visible: " + locator);
    return [b.x + b.width / 2 + dx, b.y + b.height / 2 + dy];
  }
  async function click(locator, { dx = 0, dy = 0, modifiers = [], ms = 650, double = false } = {}) {
    const [x, y] = await center(locator, dx, dy);
    await moveTo(x, y, ms);
    await sleep(120);
    for (const m of modifiers) await page.keyboard.down(m);
    mark("click");
    if (double) { await page.mouse.dblclick(x, y); mark("click", { soft: true }); } else await page.mouse.click(x, y);
    for (const m of modifiers) await page.keyboard.up(m);
  }
  async function clickLineEnd(text, opts = {}) {
    const line = page.locator(".cm-line", { hasText: text }).first();
    const b = await line.boundingBox();
    const [x, y] = [b.x + b.width - 30, b.y + b.height / 2];
    await moveTo(x, y, opts.ms ?? 650);
    await sleep(100);
    for (const m of opts.modifiers ?? []) await page.keyboard.down(m);
    mark("click");
    await page.mouse.click(x, y);
    for (const m of opts.modifiers ?? []) await page.keyboard.up(m);
  }
  async function type(text, delay = 55) {
    for (const ch of text) {
      await page.keyboard.type(ch);
      mark("key");
      await sleep(delay * (0.6 + Math.random() * 0.8) + (ch === " " ? 25 : 0));
    }
  }
  async function press(combo, label) {
    if (label) await keys(label);
    mark("key", { strong: true });
    await page.keyboard.press(combo);
  }
  async function keys(label) {
    await page.evaluate((l) => {
      const k = document.getElementById("demo-keys");
      k.innerHTML = l.split(" ").map((x) => `<kbd>${x}</kbd>`).join("");
      k.classList.add("on");
      clearTimeout(window.__keysT);
      window.__keysT = setTimeout(() => k.classList.remove("on"), 1300);
    }, label);
  }
  async function caption(title, sub = "") {
    mark("caption");
    await page.evaluate(([t, s]) => {
      const c = document.getElementById("demo-caption");
      c.classList.remove("on");
      setTimeout(() => { c.innerHTML = t + (s ? `<small>${s}</small>` : ""); c.classList.add("on"); }, c.innerHTML ? 250 : 0);
    }, [title, sub]);
    await sleep(400);
  }
  async function hideCaption() {
    await page.evaluate(() => document.getElementById("demo-caption").classList.remove("on"));
  }
  async function card(html) {
    mark("whoosh");
    await page.evaluate((h) => { const c = document.getElementById("demo-card"); c.innerHTML = h; c.classList.add("on"); }, html);
  }
  async function hideCard() {
    mark("whoosh", { out: true });
    await page.evaluate(() => document.getElementById("demo-card").classList.remove("on"));
  }
  async function waitCompile() {
    await page.waitForFunction(() => !document.querySelector(".btn.stop"), null, { timeout: 30000 });
    await sleep(500);
  }
  const completion = () => page.locator(".cm-tooltip-autocomplete");

  // ---------- the film ----------
  await page.goto(url);
  await page.waitForSelector(".welcome, button.big");
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(mouse.x, mouse.y);
  await card(`<div><div class="logo">T<sub>T</sub></div><h1>TypeToTeX</h1><p>A LaTeX editor that runs on your own computer</p>
    <div class="chips"><span>Free</span><span>Offline</span><span>Windows · macOS · Linux</span><span>Chrome</span></div></div>`);
  mark("start");
  await sleep(3400);
  await hideCard();
  await sleep(700);

  // Open a project
  await caption("Open any folder as a project", "Your files stay on your computer");
  await click(page.locator("button", { hasText: "prism-notes" }).first(), { ms: 900 });
  await page.waitForSelector(".page canvas", { timeout: 30000 });
  await sleep(1600);

  // Autocomplete
  await caption("Autocomplete for 250+ commands", "Plus your labels, citations and files");
  await clickLineEnd("White light splits");
  await sleep(300);
  await type(" This is called ");
  await type("\\textb", 110);
  await completion().waitFor();
  await sleep(700);
  await press("Enter");
  await type("dispersion", 60);
  await press("End");
  await type(", first explained by Newton~\\cite{", 50);
  await completion().waitFor();
  await sleep(600);
  await type("new", 120);
  await sleep(500);
  await press("Enter");
  await press("End");
  await type(".", 60);
  await sleep(400);

  await clickLineEnd("bends more.");
  await type(" See Section~\\ref{", 55);
  await completion().waitFor();
  await sleep(600);
  await type("sec", 120);
  await sleep(500);
  await press("Enter");
  await press("End");
  await type(".", 60);
  await sleep(500);

  // Ctrl+S compiles
  await caption("Ctrl+S saves and compiles", "Real LaTeX, no time limit");
  await sleep(300);
  await press("Control+s", "Ctrl S");
  await waitCompile();
  await sleep(1200);

  // Images
  await caption("Paths complete too", "Pick an image, see it in the PDF");
  await clickLineEnd("We measured three colours:");
  await press("Enter");
  await type("\\includegraphics[width=0.8\\linewidth]{", 45);
  await completion().waitFor();
  await sleep(900);
  await press("Enter");
  await sleep(300);
  await press("Control+s", "Ctrl S");
  await waitCompile();
  // Scroll the PDF to show the figure
  await page.evaluate(() => { const s = document.querySelector(".scroller"); s.scrollTo({ top: s.scrollHeight * 0.22, behavior: "smooth" }); });
  await sleep(1800);

  // Image and PDF viewer
  await caption("Open images and PDFs from the file list", "Zoom in, nothing to edit by accident");
  await click(page.locator(".tree button, .tree [role=treeitem]", { hasText: "figures" }).first(), { ms: 800 });
  await sleep(500);
  await click(page.locator(".tree button, .tree [role=treeitem]", { hasText: "spectrum.png" }).first(), { ms: 600 });
  await page.locator(".viewer img").waitFor({ timeout: 10000 });
  await sleep(1100);
  await click(page.getByRole("button", { name: "Zoom in", exact: true }), { ms: 700 });
  await sleep(400);
  await click(page.getByRole("button", { name: "Zoom in", exact: true }), { ms: 250 });
  await sleep(900);

  // Upload
  await caption("Right-click to upload files or folders", "Or set the main document");
  await moveTo(...(await center(page.locator(".tree button, .tree [role=treeitem]", { hasText: "chapters" }).first())), 700);
  await sleep(150);
  mark("click");
  await page.mouse.click(mouse.x, mouse.y, { button: "right" });
  await sleep(500);
  await moveTo(...(await center(page.locator("button", { hasText: "Upload folder" }).first())), 600);
  await sleep(1300);
  await press("Escape");
  await sleep(300);
  await click(page.locator(".tab, [role=tab]", { hasText: "main.tex" }).first(), { ms: 700 });
  await sleep(600);

  // PDF -> source
  await caption("Double-click the PDF to find the source", "SyncTeX, both ways");
  const pageBox = page.locator(".page").first();
  // Aim at the Snell's law equation: ask synctex where line 18 sits.
  const spot = await page.evaluate(() => window.__demoForward("main.tex", 18));
  const scale = await page.evaluate(() => parseInt(document.querySelector(".pct").textContent) / 100);
  await page.evaluate(([y]) => { const s = document.querySelector(".scroller"); const pg = document.querySelector(".page"); s.scrollTo({ top: pg.offsetTop + y - 220, behavior: "smooth" }); }, [spot.y * scale]);
  await sleep(900);
  const pb2 = await pageBox.boundingBox();
  const ex = pb2.x + (spot.x + spot.width * 0.45) * scale * ZOOM, ey = pb2.y + (spot.y + spot.height / 2) * scale * ZOOM;
  await moveTo(ex, ey, 900);
  await sleep(250);
  mark("click"); await page.mouse.dblclick(ex, ey); mark("click", { soft: true });
  await sleep(1800);

  await caption("The arrows on the divider sync both ways", "Editor to PDF, or PDF back to the editor");
  await clickLineEnd("We measured three colours:");
  await sleep(200);
  await click(page.getByTitle("Zoom in"), { ms: 700 });
  await sleep(250);
  await click(page.getByTitle("Zoom in"), { ms: 250 });
  await sleep(500);
  await clickLineEnd("Blue light has a larger", { ms: 900 });
  await sleep(200);
  await click(page.getByRole("button", { name: "Show the cursor's line in the PDF" }), { ms: 800 });
  await sleep(1800);
  await page.evaluate(() => { const s = document.querySelector(".scroller"); s.scrollBy({ top: 420, behavior: "smooth" }); });
  await sleep(900);
  await click(page.getByRole("button", { name: "Show this part of the PDF in the source" }), { ms: 600 });
  await sleep(1500);
  if (await page.locator(".tab.active", { hasText: "main.tex" }).count() === 0) {
    await click(page.locator(".tab", { hasText: "main.tex" }).first(), { ms: 600 });
    await sleep(500);
  }
  await click(page.getByRole("button", { name: "Fit width" }), { ms: 700 });
  await sleep(700);

  // Multiple cursors
  await caption("Alt+click for multiple cursors", "Type in many places at once");
  await clickLineEnd("\\item red");
  await sleep(250);
  await keys("Alt Click");
  await clickLineEnd("\\item green", { modifiers: ["Alt"], ms: 500 });
  await sleep(200);
  await clickLineEnd("\\item blue", { modifiers: ["Alt"], ms: 500 });
  await sleep(400);
  await type(" light", 110);
  await sleep(500);
  await press("Escape");
  await press("Control+s", "Ctrl S");
  await waitCompile();
  await sleep(600);

  // Errors
  await caption("Errors in plain words", "Click one to go to the line");
  await clickLineEnd("of the glass:");
  await type(" \\lense", 80);
  await press("Escape");
  await sleep(200);
  await press("Control+s", "Ctrl S");
  await waitCompile();
  await sleep(500);
  if ((await page.locator("button.summary").getAttribute("aria-expanded")) !== "true") await click(page.locator("button.summary"), { ms: 800 });
  await sleep(900);
  await click(page.locator(".problems button.error, button.error").first(), { ms: 700 });
  await sleep(900);
  for (let i = 0; i < 6 && (await page.locator(".cm-line", { hasText: "\\lense" }).count()); i++) { await press("Control+z", i ? undefined : "Ctrl Z"); await sleep(150); }
  await press("Control+s", "Ctrl S");
  await waitCompile();
  if ((await page.locator("button.summary").getAttribute("aria-expanded")) === "true") await click(page.locator("button.summary"), { ms: 600 });
  await sleep(700);

  // Layouts and swap
  await caption("Pick a layout, then swap the sides", "PDF on the left, or on top");
  await click(page.getByRole("button", { name: /^Layout:/ }), { ms: 800 });
  await sleep(800);
  await click(page.getByRole("menuitemradio", { name: /above/ }), { ms: 600 });
  await sleep(1300);
  await click(page.getByRole("button", { name: /^Layout:/ }), { ms: 700 });
  await sleep(600);
  await click(page.getByRole("menuitemcheckbox", { name: /Swap/ }), { ms: 600 });
  await sleep(300);
  if (await page.getByRole("menuitemcheckbox").count()) await page.keyboard.press("Escape");
  await sleep(1200);
  await press("Control+Alt+2", "Ctrl Alt 2");
  await sleep(1400);
  await press("Control+Alt+0", "Ctrl Alt 0");
  await sleep(1300);

  // Palette and themes
  await caption("Ctrl+K: every command, every file", "And 17 editor themes, light or dark");
  await press("Control+k", "Ctrl K");
  await sleep(500);
  await type("dracula", 90);
  await sleep(600);
  await press("Enter");
  await sleep(1100);
  await press("Control+k", "Ctrl K");
  await sleep(400);
  await type("dark theme", 80);
  await sleep(500);
  await press("Enter");
  await sleep(1300);
  await caption("Dark pages or white pages", "Your choice in the dark theme");
  await click(page.locator(".btn.pdfmode"), { ms: 800 });
  await sleep(1400);
  await click(page.locator(".btn.pdfmode"), { ms: 300 });
  await sleep(1000);
  await caption("Four themes, and updates in one click", "White, Paper, Dark or follow your computer");
  await click(page.getByRole("button", { name: "Settings" }), { ms: 800 });
  await sleep(700);
  await click(page.locator(".sheet button, [role=dialog] button", { hasText: /^White$/ }).first(), { ms: 700 });
  await sleep(1000);
  await click(page.locator(".sheet button, [role=dialog] button", { hasText: "TypeToTeX" }).first(), { ms: 700 });
  await sleep(1100);
  await page.evaluate(() => {
    // Ease the sheet down to its Updates section.
    const el = [...document.querySelectorAll("h3")].find((h) => h.textContent === "Updates");
    let sc = el?.parentElement;
    while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
    if (!sc) return;
    const from = sc.scrollTop, to = from + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 40, t0 = performance.now();
    const step = (now) => { const t = Math.min(1, (now - t0) / 900); sc.scrollTop = from + (to - from) * (1 - Math.pow(1 - t, 3)); if (t < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  await sleep(2600);
  await press("Escape");
  await sleep(600);

  // Outline
  await caption("An outline of your headings", "Jump around long documents");
  await click(page.getByRole("tab", { name: "Outline" }));
  await sleep(600);
  await click(page.locator("nav.rail button", { hasText: "Measurement" }).first(), { ms: 600 });
  await sleep(900);
  await click(page.locator("nav.rail button", { hasText: "Introduction" }).first(), { ms: 600 });
  await sleep(700);
  await click(page.getByRole("tab", { name: "Files" }), { ms: 600 });
  await sleep(400);

  // Compile modes
  await caption("Compile modes for big documents", "Full, fast, draft without images, or just this file");
  await click(page.getByRole("button", { name: "Compile options" }));
  await sleep(900);
  await moveTo(...(await center(page.locator(".menu select").first())), 600);
  await sleep(900);
  await click(page.getByRole("menuitemradio", { name: /Draft/ }), { ms: 700 });
  await waitCompile();
  await page.evaluate(() => { const s = document.querySelector(".scroller"); s.scrollTo({ top: s.scrollHeight * 0.22, behavior: "smooth" }); });
  await sleep(1600);
  await click(page.getByRole("button", { name: "Compile options" }), { ms: 600 });
  await sleep(500);
  await click(page.getByRole("menuitemradio", { name: /Full/ }), { ms: 500 });
  await waitCompile();
  await sleep(600);

  // Project menu
  await caption("The project menu", "Show in Finder, recent projects, open another folder");
  await click(page.locator("header .crumb"), { ms: 800 });
  await sleep(1800);
  await press("Escape");
  await sleep(400);

  // GitHub
  await caption("Sync with GitHub", "No git needed. Co-authors' changes come back too.");
  await click(page.locator("header button", { hasText: "GitHub" }), { ms: 800 });
  await sleep(700);
  await click(page.getByRole("button", { name: "Sign in with GitHub" }));
  await page.locator("button.code").waitFor();
  await sleep(600);
  await moveTo(...(await center(page.locator("button.code"))), 600);
  await page.locator(".repos").waitFor({ timeout: 10000 });
  await sleep(700);
  await click(page.locator(".repos button", { hasText: "prism-notes" }));
  await sleep(600);
  await click(page.getByRole("button", { name: "Link and sync" }));
  await page.locator(".linked").waitFor();
  mark("success");
  await sleep(1800);
  await press("Escape");
  await sleep(500);
  await click(page.locator("header button", { hasText: "Sync" }), { ms: 800 });
  await sleep(1500);
  mark("success");
  await sleep(1600);
  await hideCaption();

  // Chrome extension
  await card(`<div><h1>Also in Chrome</h1><p>Add the TypeToTeX extension to use the same editor in a browser tab</p>
    <div class="chips"><span>Chrome · Brave · Edge</span><span>Uses your local TeX</span><span>Your files stay on your computer</span></div></div>`);
  await sleep(3800);

  // Outro
  await card(`<div><div class="logo">T<sub>T</sub></div><h1>Download TypeToTeX</h1><p>github.com/hridoy100/TypeToTeX</p>
    <div class="chips"><span>Windows</span><span>macOS</span><span>Linux</span><span>Free for non-commercial use</span></div></div>`);
  await sleep(4200);
  mark("end");

  const video = page.video();
  await context.close();
  await browser.close();
  const file = await video.path();
  fs.renameSync(file, path.join(work, "raw.webm"));
  fs.writeFileSync(path.join(work, "events.json"), JSON.stringify(events, null, 1));
  console.log("recorded", path.join(work, "raw.webm"), events.length, "events,", events.at(-1).t.toFixed(1), "s");
})();
