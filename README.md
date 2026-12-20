<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.svg">
    <img src="docs/hero-light.svg" alt="TypeToTeX: write LaTeX and see it typeset. LaTeX source appears in an editor and becomes a typeset PDF page, offline" width="900">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.dmg"><img src="docs/download/macos.svg" alt="Download TypeToTeX for macOS (Apple Silicon and Intel)" width="420"></a><br>
  <a href="https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.exe"><img src="docs/download/windows.svg" alt="Download TypeToTeX for Windows" width="420"></a><br>
  <a href="https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.AppImage"><img src="docs/download/linux-appimage.svg" alt="Download TypeToTeX for Linux (AppImage)" width="420"></a><br>
  <a href="https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.deb"><img src="docs/download/linux-deb.svg" alt="Download TypeToTeX for Linux (.deb)" width="420"></a><br>
  <a href="#chrome-extension"><img src="docs/download/chrome.svg" alt="Get TypeToTeX for Chrome (extension)" width="420"></a>
</p>

<p align="center"><sub>Free for non-commercial use · No account · Works offline · <a href="#download">All downloads</a> · <a href="https://github.com/hridoy100/TypeToTeX/releases/latest">Release notes</a> · <a href="#frequently-asked-questions">FAQ</a></sub></p>

<p align="center">
  <a href="https://github.com/hridoy100/TypeToTeX/releases/latest"><img src="https://img.shields.io/github/v/release/hridoy100/TypeToTeX?style=for-the-badge&color=6D28D9&label=Release" alt="Latest release"></a>
  <a href="https://github.com/hridoy100/TypeToTeX/releases"><img src="https://img.shields.io/github/downloads/hridoy100/TypeToTeX/total?style=for-the-badge&color=047857&label=Downloads" alt="Total downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-PolyForm%20Noncommercial-0369A1?style=for-the-badge" alt="PolyForm Noncommercial license"></a>
  <a href="https://github.com/hridoy100/TypeToTeX/stargazers"><img src="https://img.shields.io/github/stars/hridoy100/TypeToTeX?style=for-the-badge&color=3A3A48&label=Stars" alt="GitHub stars"></a>
</p>

# TypeToTeX: a fast, offline LaTeX editor

**TypeToTeX is a small LaTeX editor for Windows, macOS and Linux that runs on your own computer.** Write LaTeX on the left and see the PDF on the right. It compiles with the TeX distribution already on your machine (MiKTeX, TeX Live or MacTeX), so there's no account, no upload and no compile time limit, and it works without internet.

## See TypeToTeX in action

[https://github.com/user-attachments/assets/fa870c64-7f5a-4409-9c86-19701a10fd17
](https://github.com/user-attachments/assets/e3d0ba7e-a8b4-4756-9c32-89addd52d2a4)

<p align="center"><sub>Compile with Ctrl+Enter, format with Ctrl+I and Ctrl+B, autocomplete a reference, double-click the PDF to jump to the source, Ctrl+Alt+J to jump back, and Ctrl+K for every command.</sub></p>

## What it does

- **Source and PDF side by side.** Compile with Ctrl+Enter or on every save; the preview keeps your place.
- **Your layout.** The Layout menu in the top bar puts the editor and PDF side by side or one above the other, or shows just one of them. Drag the divider to resize; double-click it to split evenly.
- **Jump between them.** Double-click the PDF to land on the source line. Press Ctrl+Alt+J to see the current line in the PDF.
- **Readable errors.** Problems are listed under the editor in plain words. Click one to go to the line.
- **Helpful editor.** LaTeX highlighting, autocomplete for about 250 commands (type `\textb` for `\textbf{}`), environments, packages, your own `\newcommand` macros, `\ref` labels, `\cite` keys and file names for `\input` and `\includegraphics`, Ctrl+B / I / M for bold, italic and math, find and replace, an outline of your headings.
- **Command palette.** Ctrl+K finds any action or file.
- **Your folders, your files.** Open any folder as a project. Nothing is copied or uploaded unless you link it to GitHub. Build output goes in a hidden `.typetotex` folder.
- **Sync with GitHub.** Connect your GitHub account, link a project to a new or existing repository, and press Sync to send your changes and bring back your co-authors'. No git install needed. If a file changed on both sides, both versions are kept.
- **Drag and drop, or upload.** Drop files or folders from Finder or Explorer onto the file tree, or right-click a folder and pick Upload files or Upload folder. Drag inside the tree to move things. Changes made outside TypeToTeX (another editor, git) show up by themselves.
- **Also in Chrome.** Prefer a browser tab? The [Chrome extension](#chrome-extension) is the same editor in Chrome, Brave or Edge. It compiles with your local TeX through the TypeToTeX app, so nothing is uploaded.
- **See your figures.** Click an image or PDF in the file tree to view it read-only, with zoom.
- **Compile modes.** The arrow beside Compile picks what it runs: **Full** (every pass and the bibliography), **Fast** (one pass with images), **Draft** (one pass with images as boxes, the fastest for big documents) or **Current file only** (just the chapter you're editing, into its own PDF so the full one stays). The same menu has Compile when saving and Recompile from scratch.
- **Starts you off.** New projects from Blank, Article, Thesis or Slides templates.
- **Checks your TeX setup** and tells you exactly what to install if something is missing.
- **pdfLaTeX, XeLaTeX or LuaLaTeX**, chosen per project or with a `% !TeX program = xelatex` line.
- Light and dark app themes, plus 16 editor colour schemes: TextMate, Eclipse, GitHub Light, Solarized, Tomorrow, Xcode, Dracula, Monokai, Cobalt, Nord, One Dark, Gruvbox, Twilight and more. A 3 MB app with no bundled server.

## Screenshots

| | |
|---|---|
| ![Editor with the outline and the PDF preview](docs/screenshots/editor-and-pdf.png) | ![Dark theme with the problems list](docs/screenshots/dark.png) |
| Source, outline and PDF side by side | Dark theme, with errors you can click |
| ![Autocomplete suggesting a label](docs/screenshots/autocomplete.png) | ![Command palette](docs/screenshots/command-palette.png) |
| Autocomplete for labels, citations and commands | Ctrl+K for every action and file |
| ![TeX setup check](docs/screenshots/tex-setup.png) | ![New project from a template](docs/screenshots/new-project.png) |
| TeX setup tells you what to install | Start from a template |
| ![Welcome screen](docs/screenshots/welcome.png) | ![Settings](docs/screenshots/settings.png) |
| Recent projects | Settings, per project and global |
| ![TypeToTeX in a Chrome tab](docs/screenshots/chrome-extension.png) | |
| The Chrome extension, compiling with local TeX | |

## Download

| Your computer | Download | Notes |
|---|---|---|
| **Windows** 10 / 11 | [TypeToTeX.exe](https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.exe) | If SmartScreen appears: More info, then Run anyway |
| **Mac** (Apple Silicon or Intel) | [TypeToTeX.dmg](https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.dmg) | One download for every Mac running macOS 11 or later |
| **Linux** x64 | [TypeToTeX.AppImage](https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.AppImage) | Any distribution: make it executable, then run |
| **Debian / Ubuntu** x64 | [TypeToTeX.deb](https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.deb) | `sudo apt install ./TypeToTeX.deb` |
| **Chrome**, Brave, Edge | [TypeToTeX-Chrome.zip](https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX-Chrome.zip) | Needs the app above; see [Chrome extension](#chrome-extension) |

The installers aren't code-signed yet, so Windows and macOS show a warning the first time; the steps below get past it. Every version is listed under [Releases](https://github.com/hridoy100/TypeToTeX/releases).

### Install

TypeToTeX needs a **TeX distribution** (the free program that turns LaTeX into PDF). If it can't find one, the **TeX setup** screen shows the exact steps for your system.

**Windows 10/11.** Run `TypeToTeX.exe` (if SmartScreen appears: More info, then Run anyway). Then install MiKTeX and Perl:

```powershell
winget install --id MiKTeX.MiKTeX --exact
winget install --id StrawberryPerl.StrawberryPerl --exact
```

In MiKTeX Console, set **Install missing packages** to **Always**.

**macOS 11+.** Open `TypeToTeX.dmg` and drag TypeToTeX to Applications. If macOS says it "could not verify" TypeToTeX, open System Settings › Privacy & Security, scroll down and click **Open Anyway** (on older macOS, right-click the app and choose Open). If it says the app is damaged, run `xattr -cr /Applications/TypeToTeX.app`. Then install TeX:

```bash
brew install --cask mactex-no-gui
```

**Linux.** Make the AppImage executable and run it, or install the .deb. Then install TeX, for example on Ubuntu:

```bash
sudo apt install texlive-latex-extra texlive-fonts-recommended latexmk
```

### Chrome extension

Prefer working in a browser tab? TypeToTeX also runs as a Chrome extension (Chrome, Brave and Edge). It is the same editor; compiling and your files go through the TypeToTeX app, which Chrome starts in the background, so your local TeX does the work and nothing is uploaded.

1. Install the TypeToTeX app above and open it once. It registers itself with your browsers; no admin rights needed.
2. Download [TypeToTeX-Chrome.zip](https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX-Chrome.zip) and unzip it.
3. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the unzipped folder.
4. Click the TypeToTeX button in the toolbar. It opens in a tab.

If the tab says TypeToTeX isn't connected, open the app once more (for example after moving it to another folder) and reload the tab.

## Shortcuts

| Keys | Action |
|---|---|
| Ctrl/⌘ Enter | Compile |
| Ctrl/⌘ Shift Enter | Draft compile once (images as boxes) |
| Ctrl/⌘ S | Save, and compile if that's on (Shift saves all) |
| Ctrl/⌘ K | Command palette |
| Ctrl/⌘ B / I / M | Bold, italic, inline math (press again to undo) |
| Ctrl/⌘ Alt J | Show the current line in the PDF |
| Ctrl/⌘ Alt 1 / 2 / 3 / 4 | Layout: editor only, side by side, stacked, PDF only |
| Double-click PDF | Go to the source line |
| Alt click (or Ctrl/⌘ click) | Add another cursor; click it again to remove it |
| Alt Shift drag | Select a column, with a cursor on every line |
| Ctrl/⌘ D | Add the next match of the selection as another cursor |
| Esc | Back to a single cursor |
| Ctrl/⌘ F | Find and replace |
| Ctrl/⌘ O | Open a project folder |
| Ctrl/⌘ , | Settings |
| Ctrl/⌘ \\ | Show or hide the side panel |

## Frequently asked questions

### Is TypeToTeX free?
Yes, for non-commercial use: personal projects, study, research, teaching, and work at charities, schools and public bodies. There's no account, no trial and no paid tier. Commercial use needs a separate licence (see [License](#license)).

### Do I need to install TeX Live or MiKTeX?
Yes. TypeToTeX uses the TeX distribution on your computer to make the PDF. If it can't find one, the TeX setup screen shows exactly what to install for your system.

### How do I update?

TypeToTeX checks for new versions by itself and shows **Update now** when one is out. It installs in place and restarts, with no admin password needed. You can also use Settings › Check for updates. The .deb package updates through your package manager instead.

### Does it work offline?
Yes. Writing and compiling never need internet. Your projects are ordinary folders on your own disk, and nothing is uploaded unless you turn on GitHub sync for a project.

### How does GitHub sync work?
Click GitHub in the top bar, sign in, and pick a repository (or create a private one). After that the button says Sync: it uploads what you changed, downloads what changed on GitHub, and makes one commit. Build output and LaTeX auxiliary files stay local. If the same file changed in both places, your version is uploaded and GitHub's is saved beside it as `name (GitHub).tex`. GitHub is optional: everything else works without an account.

### Is there a compile time limit?
No. Compiles run on your own computer for as long as they need. For big documents, the Fast, Draft and Current file only compile modes bring previews back in a fraction of the time.

### Can I compile just one page?
Not a single page: where a page starts depends on everything before it, so LaTeX has to typeset from the beginning. The closest thing is **Current file only**, which typesets just the chapter you're editing with your document's preamble. References to other chapters still resolve from your last full compile.

### Can I open a project I wrote somewhere else?
Yes. Any folder with .tex files is a project: open it with Ctrl+O. Projects downloaded from online editors as a .zip work once unzipped.

### Which engines are supported?
pdfLaTeX, XeLaTeX and LuaLaTeX through latexmk, with BibTeX or biber. Pick one per project, or put `% !TeX program = xelatex` at the top of the main file.

### Does it work on Windows, Mac and Linux?
Yes: Windows 10 and 11, macOS 11 or later on Apple Silicon and Intel, and Linux (AppImage or .deb).

## Build from source

You need Node 20+, Rust, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```bash
npm install
npm run tauri dev            # desktop app with hot reload
npm run dev                  # interface only, in a browser, with a demo project
npm test                     # interface tests
cd src-tauri && cargo test   # backend tests (compile tests run when TeX is installed)
npm run tauri build          # installers for this platform
```

Merging to `main` builds installers for every platform and publishes them as release `v<version>` (from `package.json`) if that version isn't released yet. To ship an update, bump the version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`. Pull requests that touch the app build all installers too, as downloadable workflow artifacts, without publishing.

### How it's put together

- **Tauri 2** shell with a **Rust** backend: project files, the LaTeX build, log parsing, SyncTeX, TeX detection, templates.
- **Svelte 5 + TypeScript** interface, built with Vite; **CodeMirror 6** editor with TypeToTeX's own LaTeX mode; **pdf.js** preview.

```
src/                    interface
  lib/api.ts            typed calls into the backend
  lib/store.svelte.ts   app state
  lib/editor/           editor setup, LaTeX mode, autocomplete, formatting
  lib/components/       command bar, file tree, PDF viewer, dialogs
src-tauri/src/          backend
  workspace.rs          project folder access, confined to the project root
  watcher.rs            notices outside changes to the project folder
  compile.rs            runs latexmk (or the engine) into .typetotex/build
  diagnostics.rs        turns the TeX log into errors and warnings with file:line
  synctex.rs            source to PDF and PDF to source
  toolchain.rs          finds TeX programs and reports what is installed
  index.rs              labels, bibliography keys and macros for autocomplete
  sync.rs               two-way GitHub sync plan (no git needed)
  github.rs             GitHub sign-in and REST client
  templates.rs          starter projects
  project_config.rs     per-project main file and engine
  settings.rs           preferences and recent projects
```

## License

TypeToTeX is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). Copyright © 2026 Raihanul Alam Hridoy ([@hridoy100](https://github.com/hridoy100)).

**Not for commercial use.** You're free to use, study, change and share TypeToTeX for personal projects, study, research, teaching, hobby work, and at charities, schools and government bodies. Using it to make money, inside a company, or as part of a paid product or service is not allowed without a separate commercial licence. To ask about one, [open an issue](https://github.com/hridoy100/TypeToTeX/issues).

Versions released before 2.0.1 were published under the MIT License, and those copies stay MIT.
