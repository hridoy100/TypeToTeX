# Contributing to TypeToTeX

Thank you for thinking about helping! TypeToTeX is a small project, and **contributors are very welcome**: whether you fix a typo, report a bug, test on your computer, or build a whole feature. You don't need to be a LaTeX or Rust expert to help.

## Ways to help

- **Report a bug.** Something broken, confusing or slow? [Open an issue](https://github.com/hridoy100/TypeToTeX/issues/new).
- **Suggest an idea.** Tell us what would make writing LaTeX easier for you.
- **Test on your system.** Try TypeToTeX on your version of Windows, macOS or Linux, or with your TeX distribution (MiKTeX, TeX Live, MacTeX, TinyTeX), and tell us what happened.
- **Improve the docs.** Clearer install steps, better screenshots, fixed typos in the README.
- **Add a keyboard sound.** Add a synthesized or recorded profile in [`src/lib/keyboards.ts`](src/lib/keyboards.ts) and try it with the ▶ button in Settings. For recordings, include the WAV files and their source and license in `public/sounds/typing/<id>/`.
- **Write code.** Fix a bug, add an editor feature, improve the PDF viewer, the Chrome extension, or GitHub sync. Issues labelled [`good first issue`](https://github.com/hridoy100/TypeToTeX/labels/good%20first%20issue) are a good place to start.

Not sure where to begin? Open an issue and say hello. We're happy to point you to something that fits.

## Reporting a bug

A good bug report helps us fix things quickly. Please include:

1. **What you did**, step by step.
2. **What you expected**, and **what happened** instead. A screenshot helps a lot.
3. **Your setup:** your system (for example "macOS 15, Apple Silicon"), the TypeToTeX version (Settings › Updates), and your TeX distribution. **Settings › Check TeX setup…** shows what TypeToTeX found.
4. **For compile problems:** a small `.tex` file that shows the problem, and the log from the problems drawer if there is one.

Please search the [existing issues](https://github.com/hridoy100/TypeToTeX/issues) first, in case it's already reported.

## Setting up for development

You need **Node 20+**, **Rust**, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system. A TeX distribution is needed to compile documents (see the [README](README.md#install-tex)).

```bash
git clone https://github.com/hridoy100/TypeToTeX.git
cd TypeToTeX
npm install
npm run tauri dev     # the desktop app, with hot reload
```

Working only on the interface? `npm run dev` runs it in a browser with a demo project, no Rust needed.

The README's [How it's put together](README.md#how-its-put-together) section explains where things live.

## Making a change

1. **Fork** the repository and create a branch for your change, for example `fix-pdf-zoom`.
2. **Keep it focused.** One fix or feature per pull request is easiest to review. For a bigger change, open an issue first so we can agree on the approach before you spend time on it.
3. **Check your work** before you open the pull request:

   ```bash
   npm test                       # interface tests
   npm run check                  # Svelte and TypeScript checks
   (cd src-tauri && cargo test)   # backend tests
   # changed sync, sharing or comments? several people against a stand-in GitHub:
   (cd src-tauri && cargo build) && node --test scripts/collab-test/*.test.mjs
   ```

   Add a test when you fix a bug or add logic that can be tested.
4. **Add a line to [CHANGELOG.md](CHANGELOG.md)** under `## Unreleased`, written for users ("The PDF keeps its zoom when…"), not for developers.
5. **Don't change the version number.** The maintainer bumps it when a release is made.
6. **Open a pull request** that says what changed and why. Screenshots or a short clip help for anything visible.

### Style

- **Interface:** Svelte 5 with runes (`$state`, `$derived`, `$effect`) and TypeScript.
- **Backend:** Rust, formatted with `cargo fmt`.
- **Words in the app:** short, plain and friendly. Say what happened and what to do next, without jargon. Many TypeToTeX users are students writing their first LaTeX document.
- **Works everywhere:** remember Windows, macOS and Linux, and both the light and dark themes.
- **Offline first:** TypeToTeX must keep working without internet, and must never upload a user's files unless they ask (as with GitHub sync).

## Licence of contributions

TypeToTeX is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). By sending a contribution, you agree that it is licensed under the same licence, and that the maintainer may also include it in versions of TypeToTeX offered under a separate commercial licence. Please only send work that you wrote yourself, or that you have the right to share under these terms.

## Be kind

Be respectful and patient with everyone: users, contributors and maintainers. Assume good intent, keep feedback about the work rather than the person, and help newcomers feel welcome. Harassment or abuse of any kind isn't tolerated.

## Questions

Open an [issue](https://github.com/hridoy100/TypeToTeX/issues) with your question. There are no silly questions.

Thank you for helping make TypeToTeX better! 💜
