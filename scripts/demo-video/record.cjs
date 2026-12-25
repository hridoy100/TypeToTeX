// Records the scenes of the TypeToTeX demo video:
//
//   npm run build && npx vite preview --port 5179            (in another terminal)
//   cargo build --manifest-path src-tauri/Cargo.toml
//   node scripts/engine.mjs && ln -s ../../engine src-tauri/target/debug/engine
//   node scripts/demo-video/record.cjs <work-dir> [--draft] [scene …]
//
// It is the real app: its own backend, real LaTeX and a real built-in model (Gemma 4 E4B,
// downloaded in the app before). Only GitHub is a stand-in, from scripts/collab-test.
// assemble.py then puts the scenes together with sound, and narrate.py speaks narration.json.
const fs = require("node:fs");
const path = require("node:path");
const { Studio } = require("./studio.cjs");
const { Host } = require("./host.cjs");
const { scenes, ready } = require("./scenes.cjs");

const args = process.argv.slice(2);
const draft = args.includes("--draft");
const [work, ...wanted] = args.filter((a) => !a.startsWith("--"));
const url = process.env.DEMO_URL || "http://localhost:5179";

async function record(name) {
  const scene = scenes[name];
  const home = path.join(work, "homes", name, "maya");
  fs.rmSync(home, { recursive: true, force: true });
  const project = path.join(home, "Documents", "prism-paper");
  fs.cpSync(path.join(__dirname, "project"), project, { recursive: true });
  for (const [file, text] of Object.entries(scene.files ?? {})) fs.writeFileSync(path.join(project, file), text);
  const answers = path.join(work, "answers");
  fs.mkdirSync(answers, { recursive: true });
  const settings = { recentProjects: [project], compileMode: "full", ai: { builtinModel: "gemma-4-e4b" }, ...scene.settings };
  const world = scene.world ? await scene.world({ home, project, answers, settings }) : {};
  const host = new Host({ home, answers, settings, login: world.login, github: world.github });
  let studio;
  try {
    studio = await Studio.open({ name, out: path.join(work, draft ? "draft" : "scenes"), url, draft, storage: { "typetotex.rail": scene.rail === false ? "closed" : "open" }, backend: (cmd, a) => host.call(cmd, a) });
    host.onEvent = (event, payload) => studio.app.evaluate(([e, p]) => window.__emit(e, p), [event, payload]).catch(() => {});
    Object.assign(studio, { host, project, world });
    if (!scene.closed) {
      await studio.until(() => document.querySelector(".welcome li button"));
      await studio.app.evaluate(() => [...document.querySelectorAll(".welcome li button")][0].click());
      await ready(studio);
      if (scene.open) {
        await openFile(studio, scene.open);
      }
      if (scene.prepare) await scene.prepare(studio);
    }
    studio.start();
    await scene.film(studio);
    await studio.finish();
  } catch (e) {
    console.error(`[${name}]`, e.message);
    await studio?.page.screenshot({ path: path.join(work, `${name}-failed.png`) }).catch(() => {});
    studio?.film?.stdin.end();
    await studio?.browser.close();
    process.exitCode = 1;
  } finally {
    host.close();
    world.close?.();
  }
}

/** Open a file through the command palette, before filming. */
async function openFile(s, file) {
  await s.page.keyboard.press("Control+k");
  await s.skip(200);
  await s.page.keyboard.type(file);
  await s.skip(200);
  await s.page.keyboard.press("Enter");
  await s.skip(600);
}

(async () => {
  for (const name of wanted.length ? wanted : Object.keys(scenes)) await record(name);
  process.exit();
})();
