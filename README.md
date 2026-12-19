<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.svg">
    <img src="docs/hero-light.svg" alt="TypeTeX: write LaTeX and see it typeset. LaTeX source appears in an editor and becomes a typeset PDF page, offline" width="900">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Mac-AppleSilicon.dmg"><img src="docs/download/macos-apple-silicon.svg" alt="Download TypeTeX for macOS (Apple Silicon)" width="420"></a><br>
  <a href="https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Mac-Intel.dmg"><img src="docs/download/macos-intel.svg" alt="Download TypeTeX for macOS (Intel)" width="420"></a><br>
  <a href="https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Windows-Setup.exe"><img src="docs/download/windows.svg" alt="Download TypeTeX for Windows" width="420"></a><br>
  <a href="https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Linux.AppImage"><img src="docs/download/linux-appimage.svg" alt="Download TypeTeX for Linux (AppImage)" width="420"></a><br>
  <a href="https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Linux.deb"><img src="docs/download/linux-deb.svg" alt="Download TypeTeX for Linux (.deb)" width="420"></a>
</p>

<p align="center"><sub>Free for non-commercial use · No account · Works offline · <a href="#download">All downloads</a> · <a href="https://github.com/hridoy100/TypeTeX/releases/latest">Release notes</a> · <a href="#frequently-asked-questions">FAQ</a></sub></p>

<p align="center">
  <a href="https://github.com/hridoy100/TypeTeX/releases/latest"><img src="https://img.shields.io/github/v/release/hridoy100/TypeTeX?style=for-the-badge&color=6D28D9&label=Release" alt="Latest release"></a>
  <a href="https://github.com/hridoy100/TypeTeX/releases"><img src="https://img.shields.io/github/downloads/hridoy100/TypeTeX/total?style=for-the-badge&color=047857&label=Downloads" alt="Total downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-PolyForm%20Noncommercial-0369A1?style=for-the-badge" alt="PolyForm Noncommercial license"></a>
  <a href="https://github.com/hridoy100/TypeTeX/stargazers"><img src="https://img.shields.io/github/stars/hridoy100/TypeTeX?style=for-the-badge&color=3A3A48&label=Stars" alt="GitHub stars"></a>
</p>

# TypeTeX: a fast, offline LaTeX editor

**TypeTeX is a small LaTeX editor for Windows, macOS and Linux that runs on your own computer.** Write LaTeX on the left and see the PDF on the right. It compiles with the TeX distribution already on your machine (MiKTeX, TeX Live or MacTeX), so there's no account, no upload and no compile time limit, and it works without internet.

## See TypeTeX in action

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

## Download

| Your computer | Download | Notes |
|---|---|---|
| **Windows** 10 / 11 | [TypeTeX-Windows-Setup.exe](https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Windows-Setup.exe) | If SmartScreen appears: More info, then Run anyway |
| **Mac** with Apple Silicon (M1 to M4) | [TypeTeX-Mac-AppleSilicon.dmg](https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Mac-AppleSilicon.dmg) | Macs from late 2020 on. Not sure? Apple menu, About This Mac, "Chip" |
| **Mac** with Intel | [TypeTeX-Mac-Intel.dmg](https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Mac-Intel.dmg) | Older Macs with an Intel processor |
| **Linux** x64 | [TypeTeX-Linux.AppImage](https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Linux.AppImage) | Any distribution: make it executable, then run |
| **Debian / Ubuntu** x64 | [TypeTeX-Linux.deb](https://github.com/hridoy100/TypeTeX/releases/latest/download/TypeTeX-Linux.deb) | `sudo apt install ./TypeTeX-Linux.deb` |

The installers aren't code-signed yet, so Windows and macOS show a warning the first time; the steps below get past it. Every version is listed under [Releases](https://github.com/hridoy100/TypeTeX/releases).

### Install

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

## Frequently asked questions

### Is TypeTeX free?
Yes, for non-commercial use: personal projects, study, research, teaching, and work at charities, schools and public bodies. There's no account, no trial and no paid tier. Commercial use needs a separate licence (see [License](#license)).

### Do I need to install TeX Live or MiKTeX?
Yes. TypeTeX uses the TeX distribution on your computer to make the PDF. If it can't find one, the TeX setup screen shows exactly what to install for your system.

### Does it work offline?
Yes. Writing and compiling never need internet. Your projects are ordinary folders on your own disk, and nothing is uploaded.

### Is there a compile time limit?
No. Compiles run on your own computer for as long as they need. For big documents, Quick compile does one pass with image placeholders so previews come back fast.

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

TypeTeX is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). Copyright © 2026 Raihanul Alam Hridoy ([@hridoy100](https://github.com/hridoy100)).

**Not for commercial use.** You're free to use, study, change and share TypeTeX for personal projects, study, research, teaching, hobby work, and at charities, schools and government bodies. Using it to make money, inside a company, or as part of a paid product or service is not allowed without a separate commercial licence. To ask about one, [open an issue](https://github.com/hridoy100/TypeTeX/issues).

Versions released before 2.0.1 were published under the MIT License, and those copies stay MIT.
