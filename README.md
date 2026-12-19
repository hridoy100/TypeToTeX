<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.svg">
    <img src="docs/hero-light.svg" alt="TypeTeX: write LaTeX and see it typeset. LaTeX source appears in an editor and becomes a typeset PDF page, offline" width="900">
  </picture>
</p>

<h3 align="center">Download TypeTeX</h3>
<p align="center">
  <a href="https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Mac-AppleSilicon.dmg"><img src="docs/download/macos-apple-silicon.svg" alt="Download TypeTeX for macOS (Apple Silicon)" width="420"></a><br>
  <a href="https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Mac-Intel.dmg"><img src="docs/download/macos-intel.svg" alt="Download TypeTeX for macOS (Intel)" width="420"></a><br>
  <a href="https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Windows-Setup.exe"><img src="docs/download/windows.svg" alt="Download TypeTeX for Windows" width="420"></a><br>
  <a href="https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Linux.AppImage"><img src="docs/download/linux-appimage.svg" alt="Download TypeTeX for Linux (AppImage)" width="420"></a><br>
  <a href="https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Linux.deb"><img src="docs/download/linux-deb.svg" alt="Download TypeTeX for Linux (.deb)" width="420"></a>
</p>
<p align="center"><sub>Free for personal, educational and other non-commercial use. <a href="#license">Not for commercial use.</a></sub></p>

<p align="center">
  <a href="https://github.com/hridoy100/TypeTeX/releases/latest"><img src="https://img.shields.io/github/v/release/hridoy100/TypeTeX?style=flat-square&labelColor=1D1B24&color=4F46E5&label=Release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-PolyForm%20Noncommercial-4F46E5?style=flat-square&labelColor=1D1B24" alt="PolyForm Noncommercial license"></a>
  <img src="https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-1D1B24?style=flat-square" alt="Windows, macOS and Linux">
</p>

# TypeTeX

**Write LaTeX. See it typeset. Everything stays on your computer.** A small, fast LaTeX editor for Windows, macOS and Linux. No account, no upload, no compile limits.

<p align="center">
  <img src="docs/demo.gif" alt="TypeTeX demo: compile with Ctrl+Enter, format with Ctrl+I and Ctrl+B, autocomplete a reference, double-click the PDF to jump to the source, Ctrl+Alt+J to jump back, and Ctrl+K for every command" width="900">
</p>
<p align="center"><sub><a href="docs/demo.mp4">Watch as MP4</a></sub></p>

## What it does

- **Source and PDF side by side.** Compile with Ctrl+Enter or on every save; the preview keeps your place.
- **Jump between them.** Double-click the PDF to land on the source line. Press Ctrl+Alt+J to see the current line in the PDF.
- **Readable errors.** Problems are listed under the editor in plain words. Click one to go to the line.
- **Helpful editor.** LaTeX highlighting, autocomplete for commands, environments, `\ref` labels and `\cite` keys, Ctrl+B / I / M for bold, italic and math, find and replace, an outline of your headings.
- **Command palette.** Ctrl+K finds any action or file.
- **Your folders, your files.** Open any folder as a project. Nothing is copied or uploaded. Build output goes in a hidden `.typetex` folder.
- **Drag and drop.** Drop files or folders from Finder or Explorer onto the file tree to add them, and drag inside the tree to move things. Changes made outside TypeTeX (another editor, git) show up by themselves.
- **Quick compile.** One pass with images as placeholders for fast previews of big documents. Turn it on with the Quick button, or press Ctrl+Shift+Enter for a single quick run.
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

## Install

TypeTeX needs a **TeX distribution** (the free program that turns LaTeX into PDF). If it can't find one, the **TeX setup** screen shows the exact steps for your system.

**Windows 10/11.** Run `TypeTeX-Windows-Setup.exe` (if SmartScreen appears: More info, then Run anyway). Then install MiKTeX and Perl:

```powershell
winget install --id MiKTeX.MiKTeX --exact
winget install --id StrawberryPerl.StrawberryPerl --exact
```

In MiKTeX Console, set **Install missing packages** to **Always**.

**macOS 11+.** Open the DMG for your Mac (Apple menu, About This Mac, Chip) and drag TypeTeX to Applications. The first time, right-click the app and choose Open. If macOS says it is damaged, run `xattr -cr /Applications/TypeTeX.app`. Then install TeX:

```bash
brew install --cask mactex-no-gui
```

**Linux.** Make the AppImage executable and run it, or install the .deb. Then install TeX, for example on Ubuntu:

```bash
sudo apt install texlive-latex-extra texlive-fonts-recommended latexmk
```

## Shortcuts

| Keys | Action |
|---|---|
| Ctrl/⌘ Enter | Compile |
| Ctrl/⌘ Shift Enter | Quick compile once |
| Ctrl/⌘ S | Save, and compile if that's on (Shift saves all) |
| Ctrl/⌘ K | Command palette |
| Ctrl/⌘ B / I / M | Bold, italic, inline math (press again to undo) |
| Ctrl/⌘ Alt J | Show the current line in the PDF |
| Double-click PDF | Go to the source line |
| Ctrl/⌘ F | Find and replace |
| Ctrl/⌘ O | Open a project folder |
| Ctrl/⌘ , | Settings |
| Ctrl/⌘ \\ | Show or hide the side panel |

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
- **Svelte 5 + TypeScript** interface, built with Vite; **CodeMirror 6** editor with TypeTeX's own LaTeX mode; **pdf.js** preview.

```
src/                    interface
  lib/api.ts            typed calls into the backend
  lib/store.svelte.ts   app state
  lib/editor/           editor setup, LaTeX mode, autocomplete, formatting
  lib/components/       command bar, file tree, PDF viewer, dialogs
src-tauri/src/          backend
  workspace.rs          project folder access, confined to the project root
  watcher.rs            notices outside changes to the project folder
  compile.rs            runs latexmk (or the engine) into .typetex/build
  diagnostics.rs        turns the TeX log into errors and warnings with file:line
  synctex.rs            source to PDF and PDF to source
  toolchain.rs          finds TeX programs and reports what is installed
  index.rs              labels and bibliography keys for autocomplete
  templates.rs          starter projects
  project_config.rs     per-project main file and engine
  settings.rs           preferences and recent projects
```

## License

TypeTeX is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). Copyright © 2026 Raihan.

**Not for commercial use.** You're free to use, study, change and share TypeTeX for personal projects, study, research, teaching, hobby work, and at charities, schools and government bodies. Using it to make money, inside a company, or as part of a paid product or service is not allowed without a separate commercial licence. To ask about one, [open an issue](https://github.com/hridoy100/TypeTeX/issues).

Versions released before 2.0.1 were published under the MIT License, and those copies stay MIT.
