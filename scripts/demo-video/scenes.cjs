// What happens in the demo video, scene by scene. Each one starts from its own copy of the
// project, so any of them can be filmed again by itself.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { Host } = require("./host.cjs");

const LINE = ".cm-line";
const tab = (name) => ({ css: "[role=tab]", text: name, exact: true });
const button = (text, css = "button") => ({ css, text });

/** Wait for the first PDF, unfilmed, after opening the project. */
async function ready(s) {
  await s.until(() => document.querySelector(".page canvas") && document.querySelector(".state")?.textContent === "Compiled");
  await s.skip(1500);
}
const compiled = () => !document.querySelector(".drawer .spinner") && document.querySelector(".drawer .state");
const gone = (css) => !document.querySelector(css);
const there = (css) => !!document.querySelector(css);
const says = ([css, text]) => [...document.querySelectorAll(css)].some((e) => e.textContent.includes(text));

/** The cursor at the end of a line of the source. */
async function lineEnd(s, text, words = text) {
  await s.click({ css: LINE, text, words }, { spot: (b) => ({ x: b.end.x + 2, y: b.end.y }) });
}
/** Where a word is on the first page of the PDF. */
async function inPdf(s, word) {
  const html = execFileSync("pdftotext", ["-bbox", path.join(s.project, ".typetotex/build/main.pdf"), "-"], { encoding: "utf8" });
  const [, width, height] = html.match(/<page width="([\d.]+)" height="([\d.]+)"/);
  const [, x0, y0, x1, y1] = html.match(new RegExp(`xMin="([\\d.]+)" yMin="([\\d.]+)" xMax="([\\d.]+)" yMax="([\\d.]+)">${word}<`));
  const page = await s.box(".page canvas");
  return { x: page.x + ((+x0 + +x1) / 2 / width) * page.width, y: page.y + ((+y0 + +y1) / 2 / height) * page.height };
}
/** Paste a picture, as from a screenshot. It flies into the window first. */
async function paste(s, name) {
  const data = fs.readFileSync(path.join(__dirname, "pictures", `${name}.png`)).toString("base64");
  await s.page.evaluate((d) => { const p = document.getElementById("paste"); p.src = `data:image/png;base64,${d}`; p.style.display = "block"; return p.decode(); }, data);
  const show = (o, y, k) => s.page.evaluate(([o, y, k]) => { const p = document.getElementById("paste"); p.style.opacity = o; p.style.transform = `translateY(${y}px) scale(${k})`; }, [o, y, k]);
  let f = [0, 60, 1];
  await show(...f);
  const fly = async (to, ms) => {
    const from = f;
    let going = true;
    void s.tween(ms, (e) => { f = from.map((a, i) => a + (to[i] - a) * e); }).then(() => (going = false));
    while (going) { await s.frame(); await show(...f); }
  };
  await fly([1, 0, 1], 450);
  await s.wait(900);
  await s.key("Shift", "Ctrl V");
  void s.app.evaluate((d) => {
    const bytes = Uint8Array.from(atob(d), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "image.png", { type: "image/png" }));
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, data);
  await fly([0, -30, 0.7], 350);
  await s.page.evaluate(() => (document.getElementById("paste").style.display = "none"));
}

/** Smoothly scroll the panel a heading is in, so that the heading is at its top. */
function scrollTo(s, css, text) {
  return s.app.evaluate(([css, text]) => {
    const el = [...document.querySelectorAll(css)].find((e) => e.textContent.trim() === text);
    let box = el.parentElement;
    while (!/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    box.scrollTo({ top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top - 14, behavior: "smooth" });
  }, [css, text]);
}
/** Choose from a drop-down list. The list itself is drawn by the system, so it isn't filmed. */
async function choose(s, css, value) {
  await s.moveTo(css);
  s.mark("click");
  await s.app.evaluate(([css, value]) => { const e = document.querySelector(css); e.value = value; e.dispatchEvent(new Event("change", { bubbles: true })); }, [css, value]);
  await s.wait(150);
}

const AI = "AI";
const NEW = "New";
const LOGO = fs.readFileSync(path.join(__dirname, "../../public/favicon.svg"), "utf8");
const chips = (list, delay) => `<div class="chips a" style="animation-delay:${delay}s">${list.map((c) => `<span>${c}</span>`).join("")}</div>`;
const scenes = {};

scenes.title = {
  closed: true,
  async film(s) {
    await s.card(`<div><div class="a">${LOGO}</div><h1 class="a" style="animation-delay:.12s">TypeToTeX</h1><p class="a" style="animation-delay:.24s">A LaTeX editor that runs on your own computer</p>${chips(["AI that stays private", "Live collaboration", "Works offline"], 0.5)}</div>`);
    await s.wait(3600);
  },
};

scenes.basics = {
  closed: true,
  async film(s) {
    await s.caption("Open any folder and write", "The source on the left, the real PDF on the right");
    await s.wait(500);
    await s.click(".welcome li button");
    await s.watch(() => document.querySelector(".page canvas") && document.querySelector(".state")?.textContent === "Compiled");
    await s.wait(900);
    void s.zoom(1.5, { x: 470, y: 330 });
    await lineEnd(s, "White light is a mix", "glass.");
    await s.caption("Autocomplete for commands, citations and files", "It knows your own labels, macros and references too");
    await s.type(" The angles follow from Equation~\\ref", 40);
    await s.wait(300);
    await s.key("Enter");
    await s.wait(150);
    await s.type("eq", 90);
    await s.wait(700);
    await s.key("Enter");
    await s.wait(250);
    await s.key("End");
    await s.type(".", 60);
    await s.wait(250);
    void s.zoom(1.12, { x: 700, y: 330 });
    await s.caption("Ctrl+S saves and compiles", "Double-click the PDF to jump to its source");
    await s.key("Control+s", "Ctrl S");
    await s.wait(200);
    await s.watch(compiled);
    await s.wait(900);
    await s.click(await inPdf(s, "lamp"), { clicks: 2 });
    await s.wait(2000);
  },
};

scenes.live = {
  rail: false,
  settings: { ai: { enabled: false } },
  async film(s) {
    await s.caption("New: live preview", "The PDF follows while you type, before you save", NEW);
    await s.wait(500);
    void s.zoom(1.5, { x: 960, y: 200 });
    await s.click(".btn.live");
    await s.watch(there, ".btn.live.on");
    await s.wait(900);
    void s.zoom(1.12, { x: 672, y: 399 }, 1100);
    await lineEnd(s, "White light is a mix", "glass.");
    await s.type(" Red comes out on one side and violet on the other.", 50);
    await s.wait(1300);
    await s.caption("Half-typed LaTeX doesn't break it", "Open braces and formulas are closed for you in the preview", NEW);
    await s.wait(200);
    await lineEnd(s, "Blue light has a larger", "bends more.");
    await s.type(" Here $n = \\frac{c}{v}", 150);
    await s.wait(500);
    await s.key("End");
    await s.type(" is the \\textbf{speed ratio}.", 80);
    await s.wait(1700);
  },
};

scenes.models = {
  async film(s) {
    await s.caption("New: AI that runs on your own computer", "Pick Qwen3.5 or Gemma 4 in Settings. No account, and your document is never uploaded.", AI);
    await s.click("button.act[aria-label=Settings]");
    await s.wait(300);
    await s.click(tab("AI"));
    void s.zoom(1.45, { x: 672, y: 360 });
    await s.wait(900);
    await scrollTo(s, "h3", "Built-in models");
    await s.wait(1700);
    await s.click("button[aria-label='Use Qwen3.5 4B']");
    await s.wait(1700);
  },
};

scenes.fix = {
  rail: false,
  async film(s) {
    await s.caption("AI Fix repairs LaTeX errors", "It tries each change with TeX before showing it to you", AI);
    void s.zoom(1.35, { x: 420, y: 330 });
    await lineEnd(s, "White light is a mix", "glass.");
    await s.type(" It slows to about 2 \\times 10^8 metres per second.", 38);
    await s.key("Escape");
    await s.wait(250);
    await s.key("Control+s", "Ctrl S");
    await s.watch(compiled);
    await s.watch(there, ".item .ai");
    void s.zoom(1.6, { x: 420, y: 620 });
    await s.wait(1000);
    await s.click({ css: ".item .ai", text: "AI Fix" });
    await s.watch(there, ".panel .verdict, .panel p.bad", 20000);
    await s.reveal(".panel .verdict");
    await s.wait(1500);
    await s.reveal(button("Apply", ".panel .btn.primary"));
    await s.wait(1500);
    await s.click(button("Apply", ".panel .btn.primary"));
    await s.wait(300);
    void s.zoom(1.5, { x: 1010, y: 230 }, 1100);
    await s.watch(compiled);
    await s.wait(2000);
  },
};

scenes.chat = {
  async film(s) {
    await s.caption("Chat about your whole project", "Every answer links to the lines it comes from", AI);
    await s.click("button.act[aria-label=Chat]");
    await s.wait(300);
    void s.zoom(1.35, { x: 260, y: 460 });
    await s.wait(500);
    await s.type("How well do the angles agree with theory, and what caused the largest error?", 32);
    await s.key("Enter");
    void s.zoom(1.6, { x: 240, y: 260 });
    await s.watch(says, [".places", "line"], 20000);
    await s.wait(2400);
    void s.zoom(1.15, { x: 560, y: 330 });
    await s.click(".cite, .places button");
    await s.wait(2200);
  },
};

scenes.writing = {
  rail: false,
  open: "sections/method.tex",
  files: { "sections/method.tex": String.raw`\section{Method}\label{sec:method}
We used a prism of BK7 glass with an apex angle of $60^\circ$. The prism were cleaned before each run, because dust scatter the light and make the edge of each colour hard to see. A camera record where the colours lands on a screen 1.5 metres away. Every measurement was repeated ten times.
` },
  async film(s) {
    await s.caption("Improve your writing", "Fix the grammar, make it clearer or shorten it. Citations and math stay as they are.", AI);
    void s.zoom(1.5, { x: 400, y: 200 });
    await s.select(LINE, "We used a prism", "We used", "We used a prism", "ten times.");
    await s.watch(there, ".cm-ai-buttons");
    await s.wait(500);
    await s.click(button("Improve writing", ".cm-ai-buttons button"));
    void s.zoom(1.6, { x: 672, y: 330 });
    await s.watch(says, [".status", "chosen"], 20000);
    await s.wait(2400);
    await s.click(button("Apply", "footer .btn.primary"));
    void s.zoom(1.2, { x: 500, y: 260 });
    await s.wait(300);
    await s.watch(compiled);
    await s.wait(1300);
  },
};

scenes.suggest = {
  rail: false,
  async film(s) {
    await s.caption("Tab finishes your words and sentences", "Suggestions appear in grey when you pause", AI);
    void s.zoom(1.7, { x: 400, y: 340 });
    await lineEnd(s, "White light is a mix", "glass.");
    await s.type(" A rainbow forms in the same way, when sunlight enters ", 46);
    await s.watch(there, ".cm-ghost", 15000);
    await s.wait(1600);
    await s.key("Tab", "Tab");
    await s.wait(1500);
  },
};

scenes.table = {
  rail: false,
  open: "sections/results.tex",
  async film(s) {
    await s.caption("Turn a picture into a LaTeX table", "Paste a screenshot, compare, correct, insert", AI);
    await lineEnd(s, "The angles agree", "camera.");
    await paste(s, "table");
    await s.watch(there, ".kinds");
    void s.zoom(1.3, { x: 672, y: 330 });
    await s.wait(300);
    await s.click(button("Table", ".kinds .btn"));
    await s.watch(says, [".status", "compiles with it"], 25000);
    await s.wait(1300);
    await s.reveal({ css: "td", nth: -1 });
    await s.wait(1200);
    await s.click("input[placeholder='You can add it later']");
    await s.type("How far BK7 glass bends each colour.", 32);
    // It is tried with TeX again.
    await s.wait(600);
    await s.watch(says, [".status", "compiles with it"], 25000);
    void s.zoom(1.02, null, 700);
    await s.wait(400);
    await s.click(button("Insert", "footer .btn.primary"));
    await s.watch(() => !document.querySelector(".kinds"));
    await s.wait(300);
    await s.watch(compiled);
    await s.wait(300);
    await s.click(".syncbtn");
    void s.zoom(1.55, { x: 1010, y: 360 });
    await s.wait(2200);
  },
};

scenes.formula = {
  rail: false,
  async film(s) {
    await s.caption("Formulas too", "A photo or screenshot becomes LaTeX you can edit", AI);
    await lineEnd(s, "Blue light has a larger", "bends more.");
    await paste(s, "formula");
    await s.watch(there, ".kinds");
    void s.zoom(1.35, { x: 672, y: 340 });
    await s.wait(300);
    await s.click(button("Formula", ".kinds .btn"));
    await s.watch(says, [".status", "compiles with it"], 25000);
    await s.wait(1700);
    void s.zoom(1.02, null, 700);
    await s.wait(400);
    await s.click(button("Insert", "footer .btn.primary"));
    await s.watch(() => !document.querySelector(".kinds"));
    void s.zoom(1.55, { x: 960, y: 380 });
    await s.wait(300);
    await s.watch(compiled);
    await s.wait(1700);
  },
};

scenes.describe = {
  rail: false,
  open: "sections/results.tex",
  async film(s) {
    await s.caption("Describe figures for screen readers", "The model looks at the picture and drafts the text", AI);
    await s.click("button.summary");
    await s.watch(there, ".item .ai");
    void s.zoom(1.5, { x: 400, y: 600 });
    await s.wait(400);
    await s.click({ css: ".item .ai", text: "Describe" });
    await s.watch(there, ".panel .verdict, .panel p.bad", 25000);
    await s.reveal(".panel .verdict");
    await s.wait(1500);
    await s.reveal(button("Apply", ".panel .btn.primary"));
    await s.wait(2200);
  },
};

/** Maya's project on the stand-in GitHub, and Sam, who will join it. */
async function together({ home, project, answers, settings }, joined = false) {
  const { FakeGitHub } = await import("../collab-test/fake-github.mjs");
  const github = new FakeGitHub({ owner: "maya", repo: "prism-paper", users: ["maya", "sam"] });
  await github.listen();
  const maya = new Host({ home, answers, settings, login: "maya", github });
  await maya.call("open_project", { path: project });
  await maya.call("github_link", { owner: "maya", repo: "prism-paper", branch: "main" });
  await maya.call("github_sync");
  maya.close();
  const samHome = path.join(home, "../sam");
  fs.rmSync(samHome, { recursive: true, force: true });
  fs.mkdirSync(samHome, { recursive: true });
  const sam = new Host({ home: samHome, answers, login: "sam", github });
  const collab = (cmd, args = {}) => sam.call("collab", { cmd, args });
  const world = {
    login: "maya", github,
    async join() {
      const [invitation] = await collab("invitations");
      if (invitation) await collab("accept_invitation", { id: invitation.id });
      const at = await collab("join", { parent: samHome, owner: "maya", repo: "prism-paper", branch: "main" });
      await sam.call("open_project", { path: at });
      await collab("announce", { file: "main.tex" });
    },
    async edit(from, to) {
      await sam.call("github_sync");
      await sam.edit("main.tex", (t) => { if (!t.includes(from)) throw new Error(`Sam can't find ${from}`); return t.replace(from, to); });
      await sam.call("github_sync");
    },
    async comment(quote, body) {
      const text = await sam.call("read_file", { path: "main.tex" });
      const at = text.indexOf(quote);
      await collab("comment", { anchor: { path: "main.tex", line: text.slice(0, at).split("\n").length, quote, before: text.slice(Math.max(0, at - 32), at), after: text.slice(at + quote.length, at + quote.length + 32) }, body });
    },
    close() { sam.close(); github.close(); },
  };
  if (joined) {
    github.people.set("sam", "push");
    await world.join();
  }
  return world;
}

scenes.share = {
  world: together,
  async film(s) {
    await s.caption("New: write together through GitHub", "Invite people and choose what each of them can do", NEW);
    await s.click({ css: "header .btn", text: "Share" });
    await s.wait(300);
    void s.zoom(1.5, { x: 672, y: 330 });
    await s.click("input[aria-label='GitHub username']");
    await s.type("sam", 90);
    await choose(s, "select[aria-label='What they can do']", "comment");
    await s.wait(500);
    await choose(s, "select[aria-label='What they can do']", "edit");
    await s.wait(300);
    await s.click({ css: "form button", text: "Invite" });
    await s.watch(says, ["li", "not accepted yet"]);
    await s.wait(1600);
    await s.world.join();
    await s.key("Escape");
    void s.zoom(1.35, { x: 640, y: 420 });
    await s.world.edit("It splits apart when it passes through glass.", "It splits apart when it passes through glass, as in a rainbow.");
    await s.world.comment("Each colour bends by a slightly different angle", "Should we say which colour bends most?");
    await s.caption("Edits and comments arrive by themselves", "See who is here and which file they are in", NEW);
    await lineEnd(s, "Blue light has a larger", "bends more.");
    await s.type(" Violet bends the most.", 45);
    await s.key("Escape");
    await s.key("Control+s", "Ctrl S");
    void s.zoom(1.28, { x: 820, y: 250 });
    await s.watch(says, [LINE, "as in a rainbow"], 9000);
    await s.watch(there, "header .avatar", 9000);
    await s.wait(1700);
    await s.click(".cm-comment");
    await s.wait(300);
    void s.zoom(1.5, { x: 300, y: 260 });
    await s.click("textarea[aria-label=Reply]");
    await s.type("Good idea, added below.", 45);
    await s.click({ css: ".card .btn.primary", text: "Reply" });
    await s.watch(says, [".said", "added below"]);
    await s.wait(1500);
  },
};

scenes.conflict = {
  rail: false,
  world: (w) => together(w, true),
  async film(s) {
    await s.caption("Both changed the same line? You choose.", "Changes to different lines are combined for you", NEW);
    void s.zoom(1.5, { x: 420, y: 440 });
    await lineEnd(s, "Blue light has a larger", "bends more.");
    await s.world.edit("so it bends more.", "so it is bent further.");
    await s.type(" Red bends least.", 45);
    await s.key("Escape");
    await s.key("Control+s", "Ctrl S");
    await s.watch(there, ".clash", 9000);
    void s.zoom(1.2, { x: 800, y: 280 });
    await s.wait(400);
    await s.click(".clash");
    await s.watch(there, ".choose button");
    void s.zoom(1.35, { x: 672, y: 330 });
    await s.wait(1300);
    await s.click(button("Keep mine", ".choose button"));
    await s.wait(700);
    await s.click({ css: ".foot .btn.primary", text: "Save" });
    void s.zoom(1.1, null);
    await s.wait(1500);
  },
};

scenes.looks = {
  async film(s) {
    await s.caption("Themes and sounds", "White, Paper or Dark, and 16 more colour schemes for the editor", NEW);
    await s.click("button.act[aria-label=Settings]");
    await s.wait(200);
    await s.click(tab("Themes"));
    void s.zoom(1.2, { x: 672, y: 340 });
    await s.wait(500);
    await s.click(button("Paper", ".seg button"));
    await s.wait(800);
    await s.click(button("Dark", ".seg button"));
    await s.wait(800);
    await s.click("[data-theme-id=dracula]");
    await s.wait(900);
    await s.caption("Hear a real keyboard as you type", "Leopold and Rainy 75 recordings, or five made-up ones", NEW);
    await s.click(tab("Sounds"));
    await s.wait(300);
    await s.click("#soundTyping");
    await s.wait(300);
    await choose(s, "#soundKeyboard", "rainy75");
    for (let i = 0; i < 5; i++) { s.mark("key", { ch: "k", keyboard: "rainy75" }); await s.wait(110); }
    await s.wait(600);
    await s.key("Escape");
    void s.zoom(1.45, { x: 560, y: 280 });
    s.keyboard = "rainy75";
    await lineEnd(s, "White light is a mix", "glass.");
    await s.type(" Raindrops do the same to sunlight.", 75);
    await s.wait(700);
  },
};

scenes.layouts = {
  async film(s) {
    await s.caption("Arrange it your way", "PDF on either side, above or below, or on its own");
    await s.wait(500);
    await s.key("Control+Alt+Digit0", "Ctrl Alt 0");
    await s.wait(1400);
    await s.key("Control+Alt+Digit3", "Ctrl Alt 3");
    await s.wait(1300);
    await s.key("Control+Alt+Digit1", "Ctrl Alt 1");
    await s.wait(1100);
    await s.key("Control+Alt+Digit2", "Ctrl Alt 2");
    await s.wait(900);
  },
};

scenes.end = {
  closed: true,
  async film(s) {
    await s.card(`<div><div class="a">${LOGO}</div><h1 class="a" style="animation-delay:.12s">TypeToTeX</h1><p class="a" style="animation-delay:.24s">Free for non-commercial use</p>${chips(["Windows", "macOS", "Linux", "Chrome extension"], 0.45)}<p class="a" style="animation-delay:.7s;margin-top:46px"><b>github.com/hridoy100/TypeToTeX</b></p><p class="a" style="animation-delay:1s;margin-top:60px;font-size:23px;opacity:.7">Waiting times are shortened in this video</p></div>`);
    await s.wait(5200);
  },
};

module.exports = { scenes, ready };
