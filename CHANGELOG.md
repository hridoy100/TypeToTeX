# Changelog

## Unreleased

- Live editing: when you and a co-author have the same shared project open, you type in the same file together. You see their words as they type, and their cursor with their name. Click a co-author at the top to go to where they are.
  - It works for projects linked to GitHub with Sync automatically on. Your computers connect to each other directly and encrypted, or through a public relay that can't read the text. Turn it off with Live editing in the GitHub window.
  - Undo only takes back your own edits. If someone drops out, their work is combined when they come back.
  - Everyone needs this version. Co-authors on an older one still sync through GitHub as before.
- Track changes: switch from Editing to Reviewing above the editor (Ctrl+Shift+A), and what you type and delete becomes a suggestion in your colour. Accept or reject suggestions in the text or in the Review panel, one by one or a whole file. Works in projects without GitHub too.
- History (the clock at the top): every version of a project on GitHub, who changed what, how it compares with now, and buttons to restore one file or the whole project.
- Live preview: the PDF follows while you type, before you save. Turn it on with the Live button above the PDF, in the Compile menu or in Settings. It is off by default, and compiling works as before.
  - TeX is started ahead of time and waits at the paragraph you're typing, so only a few pages are typeset for each change. Page numbers, references and the pages after that catch up when you pause.
  - Half-typed commands don't break it: open braces, formulas and environments are closed for the preview only, and a passage that doesn't work yet stays as it last worked. Your file isn't changed or saved. Mistakes are counted under the editor once you pause, without sounds or pop-ups.
  - The PDF scrolls to what you're typing, unless you are reading another part of it.
- AI features that run on your own computer. The app has its own model engine (llama.cpp): pick Qwen3.5 (2B, 4B or 9B) or Gemma 4 (E2B, E4B or 12B) in Settings › AI, which suggests one for your computer's memory, and switch any time. Nothing is downloaded until you agree. Ollama and LM Studio work too, and are found by themselves. Intel Macs need one of those or a smaller model that runs in the window. Your document stays on your computer. Settings › AI chooses the models and turns everything off.
  - Use any open model your computer can hold: Settings › AI lists the models you have in Ollama and LM Studio, with their size, and the built-in engine also runs model files (GGUF) you have already.
  - AI Fix, beside each error, proposes a change and tries it with TeX on a copy of your project before you apply it.
  - Chat (Ctrl+Shift+E) answers questions about your project, a figure, an error or the selected text, with links to where the answers come from.
  - Improve writing (Ctrl+Shift+G) corrects, clarifies or shortens the selected text or the current paragraph, change by change.
  - The rest of the sentence appears in grey when you pause. Tab accepts it.
  - Paste a picture into the editor to turn it into a LaTeX table or formula, or to insert the picture itself.
  - Draw a figure (Ctrl+Shift+D): describe a diagram or a chart, or select a paragraph and press Draw it, look at the result, ask for changes and insert it as LaTeX you can edit. Charts only show values you gave.
  - Figures without a description for screen readers are listed with the problems, and Describe drafts one. Each picture of a figure gets its own where the document class expects that.
  - Figures for blind and low-vision authors: press Ctrl+Shift+F to ask about the figure at the cursor or the open image. Have it described from the whole to the details, get a chart's data as a table, or check how it looks: words that are cut off, overlap or are too small are measured in PDF figures. Follow-up questions keep to the figure, and figures with several pictures and TikZ drawings are looked at whole.
  - The command palette and dialogs work with screen readers: the chosen command is read out, and the keyboard stays in a dialog until you close it.
- Read aloud (Ctrl+Alt+R): hear the selection, or your paper from the cursor on. Formulas are read in words ("x squared plus y squared"), references by their number, tables row by row and figures with their description. The sentence being read is marked in the editor.
  - Pause, go back or forward by sentence or section, and change the speed in the bar at the bottom. Esc stops.
  - Answers in the chat have a Read aloud button. Settings › Sounds chooses the voice and can read every new answer; this is off by default, so it doesn't talk over a screen reader.
  - Heart, a natural voice, can be downloaded in Settings › Sounds (183 MB). It runs on your computer too, and you can delete it any time.
  - It uses your computer's own voices and works offline. Voices that would send your text to a website aren't offered. On Linux it uses Speech Dispatcher.
- Words are suggested while you write, from your project first. Tab takes the first one.
- Problems point at the line with the mistake more often, such as the `\begin` that is never closed.
- On Linux, TypeToTeX no longer re-reads the project over and over while it is open.

- Projects linked to GitHub can sync by themselves: within seconds of a save, and every minute otherwise (every 30 seconds while a co-author is here). New links start with this on. For projects you linked before, turn on Sync automatically in the GitHub window.
- When you and a co-author edit different lines of a file, both edits are combined. When you change the same lines, both versions are shown side by side with Keep mine, Keep theirs and Keep both. This replaces the "(GitHub)" copies.
- Share: invite people by GitHub username and choose whether they can edit, comment or only view. Open a shared project from the start screen, where you can also accept invitations.
- Review: select text and press Comment (Ctrl+Alt+M). Reply, resolve and reopen in the new Review panel. Comments are kept as issues in the project's repository, so they also work on github.com and by email.
- See who else has the project open and which file they're in.
- A co-author's changes appear in open files without moving your cursor, and undo only undoes your own edits. Unsaved edits are combined with a version that arrives on disk instead of overwriting it.
- Syncing no longer deletes your files if the repository was deleted or you lost access to it, and leaves hidden files on GitHub, such as .gitignore, alone.
- Themes and Sounds have their own tabs in Settings.
- TypeToTeX starts in the White theme, also on a computer in dark mode. The System theme now switches between White and Dark instead of Paper and Dark. A theme you already have saved stays.
- In Settings › Sounds, preview and enable typing sounds, compile chimes, error tones and a cheer for every 100 words you write. All start off and share a volume slider.
- Choose from five synthesized keyboards (Clicky, Tactile, Deep, Typewriter and Laptop) and two recorded keyboards (Leopold FC660M with Cherry MX Brown switches and Rainy 75). Both recordings work offline.
- Swap the editor and PDF: put the PDF on the left, or on top in the stacked layout. Turn it on in the layout menu, from the command palette, or with Ctrl+Alt+0. The divider, its arrow buttons and the keyboard resize follow the swap.

## 2.3.0

- TypeToTeX as a Chrome extension (Chrome, Brave, Edge): the same editor in a browser tab. The TypeToTeX app works as its helper, started by Chrome in the background, so it compiles with your local TeX and opens your folders, settings and GitHub sign-in as usual. The app registers itself with your browsers when it starts (no admin rights). Releases include TypeToTeX-Chrome.zip. On macOS the helper runs as a background process, without a Dock icon or a spinning cursor.
- The Compile button is now a green play button (no label); hover for the shortcut and main file. The mode badge still shows when the mode isn't Full.
- The Open button moved into the project menu (click the project name, then Open another folder, or press Ctrl+O).
- The search box in the top bar is gone; search from the activity bar or Ctrl+K.
- In-app updates: an update button sits above Settings in the activity bar. It shows a red dot when a new version is out (click to update), and otherwise checks on click. TypeToTeX also checks GitHub Releases at launch and every few hours, and offers Update now, which downloads the new version, installs it in place and restarts. No admin rights needed when the app lives in your user folder. Settings shows the version and has Check for updates. Works for the Windows installer, the Mac app and the AppImage (not the .deb). This version has to be installed by hand once; later ones arrive in the app.
- Compile modes, in a menu beside the Compile button: Full, Fast (one pass with images), Draft (images as boxes) and Current file only (just the chapter you're editing, into its own PDF, with references from the last full build). The menu also has Compile when saving and Recompile from scratch. This replaces the Quick button; a saved Quick setting becomes Draft.
- Ctrl+S and Ctrl+Enter in the editor no longer compile twice.

- Layouts: editor and PDF side by side, stacked (editor above PDF), editor only or PDF only. Pick one from the Layout menu in the top bar, the command palette, or Ctrl/⌘+Alt+1 to 4. The divider drags in both directions, double-clicks back to an even split, works with the arrow keys, and remembers its position.
- In the dark theme, choose dark or white PDF pages: the sun/moon button in the PDF toolbar, or Settings › PDF in the dark theme. Applies to the preview and to PDFs opened from the file tree.
- A plain White theme, beside Paper (the warm off-white one, formerly Light) and Dark. The moon/sun button returns to whichever light theme you used last.
- Images in the viewer sit on a plain background instead of a checkerboard.
- Arrow buttons in the middle of the divider between the editor and the PDF: → shows the cursor's line in the PDF (double-click a word, then click it), ← opens the source of what the PDF is showing.
- The Settings button moved from the top bar to the bottom of the activity bar.
- A slim activity bar on the left: show or hide the side panel, switch between Files and Outline (clicking the open one again hides it), search, and settings. The panel's open state and width are remembered.
- Clicking the project name in the top bar opens a menu (Show in Finder, Copy path, recent projects, Open another folder, Close project) instead of leaving the project.
- Choose the main document from a drop-down in the Compile menu, by right-clicking a .tex file and picking Set as main document, from the command palette, or in Settings. The choice is saved with the project.
- New settings icon, and file icons coloured by type (.tex, .bib, .sty/.cls, images, PDFs).
- Upload files or whole folders from the file tree: right-click a folder or file and pick Upload files or Upload folder, or use the upload button above the tree. They're copied into that folder.
- Images (PNG, JPG, SVG, GIF, WebP and more) and PDFs open in a read-only viewer tab from the file tree, with fit, zoom and actual size. They reload when the file changes on disk.
- TeX installed without admin rights is found: TinyTeX in your home folder, or TeX Live under ~/texlive. TeX setup on macOS now shows a TinyTeX option that needs neither Homebrew nor a password.

## 2.2.0

- Sync with GitHub: connect your account, link a project to a new or existing repository, and sync both ways with one click. No git install needed; files changed on both sides are kept as two copies.
- Much richer autocomplete: about 250 commands with argument placeholders, `\usepackage` and `\documentclass` names, your own `\newcommand` macros and `\newenvironment` / `\newtheorem` environments, and file names after `\input`, `\include`, `\includegraphics` and `\bibliography`. Suggestions open by themselves after `\ref{`, `\cite{` and similar.
- Double-click in the PDF jumps to the right source line at every zoom level, and the line you land on is briefly highlighted. Jumping from the source to the PDF highlights the right words at any zoom too, and zooming afterwards no longer pulls you back to them.
- Zooming with Ctrl+scroll or a trackpad pinch keeps the spot under the pointer in place; the zoom buttons and fit modes keep the middle of the view in place.
- Multiple cursors, as in Overleaf: Alt+click (or Ctrl/⌘+click) adds a cursor, Alt+Shift+drag selects a column, Ctrl/⌘+D adds the next match, and Esc goes back to one cursor. Typing, deleting, autocomplete and Ctrl+B/I/M work at every cursor.

## 2.1.0

- TypeTeX is now TypeToTeX. Your settings, recent projects and per-project choices carry over.
- Downloads are now TypeToTeX.exe, TypeToTeX.dmg, TypeToTeX.AppImage and TypeToTeX.deb

## 2.0.2

- Downloads are now simply TypeToTeX.exe, TypeToTeX.dmg, TypeToTeX.AppImage and TypeToTeX.deb
- One Mac download that runs natively on both Apple Silicon and Intel

## 2.0.1

- Licence changed to the PolyForm Noncommercial License 1.0.0: free for non-commercial use, not for commercial use. Copies of 2.0.0 stay under MIT.
- New download buttons in the README

## 2.0.0

TypeToTeX 2 is a new app, rebuilt from the ground up on Tauri, Rust and Svelte.

- New interface: command bar with a Ctrl+K palette, Files and Outline side panel, problems drawer, light and dark themes
- Compile with latexmk or directly with pdfLaTeX, XeLaTeX or LuaLaTeX; compile on save; cancel a running build
- PDF preview that draws pages on demand and keeps your place across recompiles
- SyncTeX in both directions
- Autocomplete for commands, environments, labels and citations
- TeX setup check with install steps for Windows, macOS and Linux
- Templates for articles, theses and slides
- Much smaller download (about 3 MB on Linux) with no bundled server
- Drag files in from the desktop, drag to move within the tree, refresh button, and automatic refresh when files change on disk
- Quick compile mode: one pass with image placeholders
- Licensed MIT
