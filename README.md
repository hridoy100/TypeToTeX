<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.svg">
    <img src="docs/hero-light.svg" alt="TypeToTeX: write LaTeX and see it typeset. With Live preview, the typeset PDF page grows while LaTeX is typed in the editor" width="900">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.dmg"><img src="docs/download/macos.svg" alt="Download TypeToTeX for macOS (Apple Silicon and Intel)" width="154"></a>
  <a href="https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.exe"><img src="docs/download/windows.svg" alt="Download TypeToTeX for Windows" width="154"></a>
  <a href="https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.AppImage"><img src="docs/download/linux-appimage.svg" alt="Download TypeToTeX for Linux (AppImage)" width="154"></a>
  <a href="https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.deb"><img src="docs/download/linux-deb.svg" alt="Download TypeToTeX for Linux (.deb)" width="154"></a>
  <a href="#chrome-extension"><img src="docs/download/chrome.svg" alt="Get TypeToTeX for Chrome (extension)" width="154"></a>
</p>

<p align="center"><a href="https://hridoy100.github.io/TypeToTeX/"><b>Website</b></a> · <a href="https://hridoy100.github.io/TypeToTeX/install/"><b>Install guide</b></a></p>

<p align="center"><sub>Free for non-commercial use · No account · Works offline · <a href="#download">All downloads</a> · <a href="https://github.com/hridoy100/TypeToTeX/releases/latest">Release notes</a></sub></p>

<p align="center">
  <a href="https://github.com/hridoy100/TypeToTeX/releases/latest"><img src="https://img.shields.io/github/v/release/hridoy100/TypeToTeX?style=for-the-badge&color=6D28D9&label=Release" alt="Latest release"></a>
  <a href="https://github.com/hridoy100/TypeToTeX/releases"><img src="https://img.shields.io/github/downloads/hridoy100/TypeToTeX/total?style=for-the-badge&color=047857&label=Downloads" alt="Total downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-PolyForm%20Noncommercial-0369A1?style=for-the-badge" alt="PolyForm Noncommercial license"></a>
  <a href="https://github.com/hridoy100/TypeToTeX/stargazers"><img src="https://img.shields.io/github/stars/hridoy100/TypeToTeX?style=for-the-badge&color=3A3A48&label=Stars" alt="GitHub stars"></a>
</p>

# TypeToTeX: a fast, offline LaTeX editor

**TypeToTeX is a small LaTeX editor for Windows, macOS and Linux that runs on your own computer.** Write LaTeX on the left and see the PDF on the right. It compiles with the TeX distribution already on your machine (MiKTeX, TeX Live or MacTeX), so there's no account, no upload and no compile time limit, and it works without internet.

> [!TIP]
> **Contributors wanted!** Bug reports, testing, docs and code are all welcome. See [Contributing](CONTRIBUTING.md) to get started.

## See TypeToTeX in action

<!-- https://github.com/user-attachments/assets/27c093e2-bcb9-430c-bc94-0a071b557c6e -->

https://github.com/user-attachments/assets/ca43a917-0dc4-4a48-bbcd-b6b9952029ea


<p align="center"><sub>With narration: autocomplete and Ctrl+S to compile, Live preview while you type, then the AI features on your own computer (AI Fix, chat, better writing, sentence suggestions, tables and formulas from pictures, figure descriptions), writing together through GitHub, themes, keyboard sounds and layouts. Waiting times are shortened.</sub></p>

## What it does

- **Source and PDF side by side.** Compile with Ctrl+Enter or on every save; the preview keeps your place.
- **Live preview.** Turn on **Live** above the PDF and it follows while you type, before you save. Half-typed commands don't break it.
- **Your layout.** The Layout menu in the top bar puts the editor and PDF side by side or one above the other, or shows just one of them. Drag the divider to resize; double-click it to split evenly.
- **Jump between them.** Double-click the PDF to land on the source line. Press Ctrl+Alt+J to see the current line in the PDF.
- **Read aloud** (Ctrl+Alt+R). Hear the selection, or your paper from the cursor on, with formulas in words, references by their number, tables row by row and figures with their description. The sentence being read is marked. It uses your computer's own voices, offline, and also reads the chat's answers. On Linux those need Speech Dispatcher (`speech-dispatcher`) and a voice such as eSpeak NG. For a more natural voice on any system, download Heart under **Settings › Sounds** (183 MB); it runs on your computer as well.
- **Readable errors.** Problems are listed under the editor in plain words. Click one to go to the line.
- **Helpful editor.** LaTeX highlighting, autocomplete for about 250 commands (type `\textb` for `\textbf{}`), environments, packages, your own `\newcommand` macros, `\ref` labels, `\cite` keys and file names for `\input` and `\includegraphics`, Ctrl+B / I / M for bold, italic and math, find and replace, an outline of your headings.
- **AI on your own computer.** Fix errors with changes TeX has checked, chat about your project, improve your writing, and turn pictures into tables and formulas. Your document never leaves your computer. See [AI features](#ai-features).
- **Word suggestions.** Words from your project and common academic ones appear as you type; Tab takes the first. Needs no AI model.
- **Command palette.** Ctrl+K finds any action or file.
- **Your folders, your files.** Open any folder as a project. Nothing is copied or uploaded unless you link it to GitHub. Build output goes in a hidden `.typetotex` folder.
- **Type together, live.** Open a shared project at the same time as a co-author and you both edit the same file, with their cursor and name in the text. Your computers connect to each other directly, so there is no TypeToTeX server and nothing to set up beyond GitHub.
- **Work together through GitHub.** Link a project to a repository and it keeps itself in sync: your saves go up within seconds, your co-authors' come down. Edits to different lines are combined; if two people change the same lines, you see both versions side by side and choose. No git install needed.
- **Review and comment.** Select text and press Comment. Co-authors reply and resolve in the Review panel, or on GitHub, where each thread is an issue.
- **Track changes.** Switch from Editing to Reviewing and what you type becomes a suggestion in your colour. Accept or reject each one in the text or in the Review panel.
- **History.** See every version of a shared project, who changed what in it, and bring back a file or the whole project.
- **Share with roles.** Invite people by GitHub username as *Can edit*, *Can comment* or *Can view*, and see who is in which file.
- **Drag and drop, or upload.** Drop files or folders from Finder or Explorer onto the file tree, or right-click a folder and pick Upload files or Upload folder. Drag inside the tree to move things. Changes made outside TypeToTeX (another editor, git) show up by themselves.
- **Also in Chrome.** Prefer a browser tab? The [Chrome extension](#chrome-extension) is the same editor in Chrome, Brave or Edge. It compiles with your local TeX through the TypeToTeX app, so nothing is uploaded.
- **See your figures.** Click an image or PDF in the file tree to view it read-only, with zoom.
- **Compile modes.** The arrow beside Compile picks what it runs: **Full** (every pass and the bibliography), **Fast** (one pass with images), **Draft** (one pass with images as boxes, the fastest for big documents) or **Current file only** (just the chapter you're editing, into its own PDF so the full one stays). The same menu has Compile when saving and Recompile from scratch.
- **Starts you off.** New projects from Blank, Article, Thesis or Slides templates.
- **Checks your TeX setup** and tells you exactly what to install if something is missing.
- **pdfLaTeX, XeLaTeX or LuaLaTeX**, chosen per project or with a `% !TeX program = xelatex` line.
- Light and dark app themes, plus 16 editor colour schemes: TextMate, Eclipse, GitHub Light, Solarized, Tomorrow, Xcode, Dracula, Monokai, Cobalt, Nord, One Dark, Gruvbox, Twilight and more. A small app; most of its size is the AI model engine.

## AI features

Every model runs on your computer, so your document stays there. Nothing is downloaded until you agree, and **Settings › AI** turns it all off.

- **AI Fix.** Press it beside an error to get a proposed change. TypeToTeX first tries it on a copy of your project and tells you whether the error is gone, then you decide. Common mistakes are fixed by built-in rules, with no model.
- **Chat** (Ctrl+Shift+E). Ask about your project and get answers with links to the places they come from. Ask about a figure, an error or the text you selected, and put suggested LaTeX into the document with one click.
- **Improve writing** (Ctrl+Shift+G). Fix the grammar of the selected text or the current paragraph, make it clearer or shorten it. Each change can be kept or left out; citations, references and math aren't touched.
- **Sentence suggestions.** Pause after a space and the rest of the sentence appears in grey. Tab accepts, Ctrl+→ takes one word, Esc dismisses.
- **Tables and formulas from pictures.** Paste a screenshot into the editor and get LaTeX to compare with the picture and correct before inserting it.
- **Draw a figure** (Ctrl+Shift+D). Describe a diagram or a chart, or select a paragraph and press Draw it. You see it typeset, can ask for changes, and insert it as LaTeX (TikZ or pgfplots) that you can go on editing. Qwen3.5 4B or larger is best for this. The model decides what is in the figure; TypeToTeX places the parts, and refuses chart values that you didn't give.
- **Figure descriptions.** Figures without a description for screen readers are listed with the problems, and Describe drafts one.
- **Figures for blind and low-vision authors** (Ctrl+Shift+F). Ask about the figure at the cursor, or any image you have open, with the keyboard and a screen reader:
  - *Describe it* goes from the whole to the details. Then ask on: “And the blue line?”
  - *Make a table of its data* turns a chart into a table you can move through, with the highest and lowest values worked out.
  - *Check how it looks* finds words that are cut off, printed over each other or too small in PDF figures by measuring them, and tells you what the model sees of labels and colours.
  - Figures with several pictures and TikZ drawings work too. A second look warns you when the figure may not have the answer, and values read off a chart are marked as approximate.

### Which model it uses

The desktop app comes with its own model engine, [llama.cpp](https://github.com/ggml-org/llama.cpp), so there's nothing else to install. Pick a model under **Settings › AI**, which suggests one for your computer's memory. You can download several and switch between them. Each one writes, fixes errors and looks at pictures.

| Model | Download | Computer's memory |
|---|---|---|
| Qwen3.5 2B | 1.9 GB | 4 GB or more |
| Qwen3.5 4B | 3.4 GB | 8 GB or more |
| Gemma 4 E2B | 4.1 GB | 8 GB or more |
| Gemma 4 E4B | 6.0 GB | 16 GB or more |
| Qwen3.5 9B | 6.6 GB | 16 GB or more |
| Gemma 4 12B | 7.3 GB | 24 GB or more |

The engine runs on Windows, Linux and Macs with Apple silicon (macOS 13.3 or later). It uses the graphics card where it can, starts when you use an AI feature and frees the memory after five minutes without use. Models come from Hugging Face, are checked when they arrive, and stay on your computer until you delete them.

#### Any other open model

With a stronger computer you can use larger models, as large as it can hold. Choose **Use** beside any model in **Settings › AI**:

- **From Ollama or LM Studio.** When [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai) is running, its models are listed with their size and whether they can look at pictures. You can also have Ollama download another one from there, by its name.
- **From a file.** The built-in engine runs model files in the GGUF format, such as the ones on Hugging Face. Pick one with **Choose a file…**. It stays where it is. If the model comes with a vision file (`mmproj`), keep it in the same folder, and the model can look at pictures too. For a model split into parts, pick any of them.

If the model you use for writing can't look at pictures, another one on your computer that can is used for those.

With **Automatic**, TypeToTeX uses a built-in model you downloaded, or else Ollama or LM Studio if one is running with a model. You can also enter the address of another server on this computer that speaks OpenAI's protocol. On Intel Macs, use one of these or, where the window can use the graphics card (WebGPU), a smaller model that runs in the window. Addresses on other computers and Ollama's cloud models are never used.

The Chrome extension uses the same built-in models through the app, and can also use Chrome's own.

Models make mistakes: read what they suggest before you keep it.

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
| **Windows** 10 / 11 | [TypeToTeX.exe](https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.exe) | If SmartScreen appears: [More info, then Run anyway](#opening-typetotex-on-windows) |
| **Mac** (Apple Silicon or Intel) | [TypeToTeX.dmg](https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.dmg) | macOS 11 or later. **First launch needs one extra step:** see [Opening TypeToTeX on a Mac](#opening-typetotex-on-a-mac) |
| **Linux** x64 | [TypeToTeX.AppImage](https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.AppImage) | Any distribution: [make it executable, then run](#opening-typetotex-on-linux) |
| **Debian / Ubuntu** x64 | [TypeToTeX.deb](https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX.deb) | [`sudo apt install ./TypeToTeX.deb`](#opening-typetotex-on-linux) |
| **Chrome**, Brave, Edge | [TypeToTeX-Chrome.zip](https://github.com/hridoy100/TypeToTeX/releases/latest/download/TypeToTeX-Chrome.zip) | Needs the app above; see [Chrome extension](#chrome-extension) |

Setting up takes two steps: **install the app** for your system, then **install TeX** once. Every version is listed under [Releases](https://github.com/hridoy100/TypeToTeX/releases).

### Opening TypeToTeX on Windows

> [!NOTE]
> The installer isn't code-signed yet, so **Windows SmartScreen may warn you the first time**. This is expected, and you only see it once.

<p align="center"><img src="docs/windows-install.png" alt="Three steps: run TypeToTeX.exe; on 'Windows protected your PC' click More info; then click Run anyway" width="900"></p>

1. Run `TypeToTeX.exe`.
2. If you see **Windows protected your PC**, click **More info**.
3. Click **Run anyway**. The installer then runs as usual.

### Opening TypeToTeX on a Mac

> [!IMPORTANT]
> TypeToTeX isn't signed with an Apple developer certificate yet, so **macOS blocks it the first time you open it**. This is expected, and you only do it once.

<p align="center"><img src="docs/mac-install.png" alt="Three steps: drag TypeToTeX to Applications; open it and click Done on the 'Not Opened' message; then in System Settings, Privacy and Security, click Open Anyway" width="900"></p>

1. Open `TypeToTeX.dmg` and drag **TypeToTeX** onto **Applications**.
2. Open TypeToTeX from Applications. When macOS says it **could not verify** TypeToTeX, click **Done**.
3. Open **System Settings › Privacy & Security**, scroll down to **Security**, and click **Open Anyway** next to "TypeToTeX was blocked". Confirm with your password. From now on it opens normally.

On macOS 14 or older, you can instead right-click the app in Applications, choose **Open**, then **Open** again.

If macOS says **TypeToTeX is damaged and can't be opened**, the download was quarantined. Run this in Terminal, then open the app again:

```bash
xattr -cr /Applications/TypeToTeX.app
```

### Opening TypeToTeX on Linux

> [!NOTE]
> Pick **one** of the two downloads: the **AppImage** runs on any distribution without installing, and the **.deb** installs TypeToTeX into your app menu on Debian and Ubuntu.

<p align="center"><img src="docs/linux-install.png" alt="Make the AppImage executable with chmod +x and run it, or install the .deb with apt; if the AppImage complains about libfuse.so.2, install libfuse2" width="900"></p>

**AppImage (any distribution).** Make it executable, then run it:

```bash
chmod +x TypeToTeX.AppImage
./TypeToTeX.AppImage
```

You can also right-click the file, open **Properties**, turn on **Allow executing file as program**, and double-click it.

**.deb (Debian and Ubuntu).** Install it, then open TypeToTeX from your applications:

```bash
sudo apt install ./TypeToTeX.deb
```

If the AppImage doesn't start and mentions **libfuse.so.2** or **FUSE**, install the FUSE 2 library:

```bash
# Ubuntu 24.04 and newer
sudo apt install libfuse2t64
# Ubuntu 22.04, Debian
sudo apt install libfuse2
```

### Install TeX

> [!IMPORTANT]
> TypeToTeX needs a **TeX distribution**, the free program that turns LaTeX into PDF. Install it once. If TypeToTeX can't find one, its **TeX setup** screen checks your computer and shows the right command with a Copy button.

<p align="center"><img src="docs/install-tex.png" alt="Commands to install TeX: MiKTeX and Perl on Windows, TinyTeX or MacTeX on macOS, TeX Live on Linux" width="900"></p>

**Windows.** In PowerShell, install MiKTeX and Perl (Perl is needed by latexmk):

```powershell
winget install --id MiKTeX.MiKTeX --exact
winget install --id StrawberryPerl.StrawberryPerl --exact
```

Then open **MiKTeX Console** and set **Install missing packages** to **Always**, so packages your documents use are fetched for you.

**macOS, without Homebrew.** TinyTeX installs a small TeX Live into your home folder, with no password needed:

```bash
curl -sL "https://tinytex.yihui.org/install-bin-unix.sh" | sh -s -- "" --no-path
```

Add any package a document asks for later with `~/Library/TinyTeX/bin/*/tlmgr install <package>`.

**macOS, with Homebrew.** The full MacTeX (about 5 GB):

```bash
brew install --cask mactex-no-gui
```

**Linux.**

```bash
# Debian / Ubuntu
sudo apt install texlive-latex-extra texlive-fonts-recommended latexmk
# Fedora
sudo dnf install texlive-scheme-medium latexmk
# Arch
sudo pacman -S texlive-basic texlive-latexextra texlive-binextra
```

Then restart TypeToTeX. It finds TeX on its own, including TinyTeX and TeX Live in your home folder.

### Chrome extension

Prefer working in a browser tab? TypeToTeX also runs as a Chrome extension (Chrome, Brave and Edge). It is the same editor; compiling and your files go through the TypeToTeX app, which Chrome starts in the background, so your local TeX does the work and nothing is uploaded.

> [!NOTE]
> The extension needs the **TypeToTeX app** installed and opened once, and **TeX** installed (see above).

<p align="center"><img src="docs/chrome-install.png" alt="Four steps: open the app once; unzip TypeToTeX-Chrome.zip; at chrome://extensions turn on Developer mode and click Load unpacked; click the TypeToTeX toolbar button" width="900"></p>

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
| Ctrl/⌘ Shift E | Chat with the AI, about the selected text if there is some |
| Ctrl/⌘ Shift F | Ask about the figure at the cursor, or the open image |
| Ctrl/⌘ Shift G | Improve writing |
| Alt \\ | Suggest the rest of the sentence now |
| Ctrl/⌘ B / I / M | Bold, italic, inline math (press again to undo) |
| Ctrl/⌘ Alt J | Show the current line in the PDF |
| Ctrl/⌘ Alt R | Read aloud from the cursor, or the selection; again to pause (Esc stops) |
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


## Build from source

You need Node 20+, Rust, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```bash
npm install
npm run tauri dev            # desktop app with hot reload
node scripts/engine.mjs      # fetch the model engine for the installers (optional)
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
  lib/together/         live editing: shared documents, cursors
  lib/suggest/          track changes: suggestions, accepting and rejecting them
  lib/history/          earlier versions of a project
  lib/components/       command bar, file tree, PDF viewer, dialogs
src-tauri/src/          backend
  workspace.rs          project folder access, confined to the project root
  watcher.rs            notices outside changes to the project folder
  compile.rs            runs latexmk (or the engine) into .typetotex/build
  live.rs               live preview: typesets unsaved text with TeX processes that wait for it
  mend.rs               closes half-typed LaTeX for the live preview
  diagnostics.rs        turns the TeX log into errors and warnings with file:line
  synctex.rs            source to PDF and PDF to source
  toolchain.rs          finds TeX programs and reports what is installed
  index.rs              labels, bibliography keys and macros for autocomplete
  sync.rs               two-way GitHub sync plan (no git needed)
  merge.rs              combining two people's edits, line by line
  collab.rs             sharing, roles, who is here
  p2p.rs                direct, encrypted connections between co-authors
  suggest.rs            combining two copies of the suggested changes
  review.rs             review comments, kept as GitHub issues
  github.rs             GitHub sign-in and REST client
  templates.rs          starter projects
  project_config.rs     per-project main file and engine
  settings.rs           preferences and recent projects
```

## Contributing

TypeToTeX is looking for contributors, and you don't need to be an expert to help. You can report a bug, test on your system, improve the docs, or pick up an issue labelled [good first issue](https://github.com/hridoy100/TypeToTeX/labels/good%20first%20issue). Read [CONTRIBUTING.md](CONTRIBUTING.md) for how to set up, check your change and open a pull request.

## License

TypeToTeX is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). Copyright © 2026 Raihanul Alam Hridoy ([@hridoy100](https://github.com/hridoy100)).

**Not for commercial use.** You're free to use, study, change and share TypeToTeX for personal projects, study, research, teaching, hobby work, and at charities, schools and government bodies. Using it to make money, inside a company, or as part of a paid product or service is not allowed without a separate commercial licence. To ask about one, [open an issue](https://github.com/hridoy100/TypeToTeX/issues).

Versions released before 2.0.1 were published under the MIT License, and those copies stay MIT.
