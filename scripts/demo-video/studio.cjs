// Films the app frame by frame. The page's clock only moves one frame at a time, so the
// video is smooth however slow this computer is, and text stays sharp in close-ups.
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");

const FPS = 30;
const FRAME = 1000 / FPS;
// The window on the stage, and the app's own size in it (see stage.html).
const VIEW = { left: 120, top: 34, width: 1680, height: 900 };
const APP = { width: 1344, height: 720 };
const FIT = VIEW.width / APP.width;
/** How long backend calls seem to take, in ms. */
const HOLD = { compile: 500, live_preview: 250, trial: 500, engine_start: 100, github_sync: 500, ai: { think: 900, stream: 2200 } };

const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

class Studio {
  /** A stage with the app on it. `draft` films every sixth frame, to look at. */
  static async open({ name, out, url, backend, draft = false, storage = {} }) {
    const s = new Studio();
    Object.assign(s, { name, out, draft, t: 0, filming: false, events: [], cues: [], tweens: new Set(), frames: 0, backend });
    s.cam = { x: APP.width / 2, y: APP.height / 2, z: 1 };
    s.cur = { x: APP.width * 0.62, y: APP.height * 0.7 };
    s.browser = await chromium.launch();
    const context = await s.browser.newContext({ viewport: { width: 1920, height: 1080 }, colorScheme: "light", permissions: ["clipboard-read", "clipboard-write"] });
    s.page = await context.newPage();
    s.page.on("pageerror", (e) => console.error(`[${name}] page error:`, e.message));
    s.page.on("console", (m) => m.type() === "error" && console.error(`[${name}] console:`, m.text()));
    await context.exposeFunction("__backend", async (cmd, args) => {
      try {
        const ok = await s.backend(cmd, args);
        if (cmd === "compile" && !ok.cancelled) s.compiled = ok.ok ? "success" : "error";
        return { ok: ok ?? null };
      } catch (e) {
        return { err: String(e.message ?? e) };
      }
    });
    await context.addInitScript(`(${fs.readFileSync(path.join(__dirname, "shim.js"), "utf8").replace(/^\/\/.*\n/gm, "")})(${JSON.stringify(HOLD)})`);
    await context.addInitScript((s) => Object.entries(s).forEach(([k, v]) => localStorage.setItem(k, v)), storage);
    await context.route("**/stage", (r) => r.fulfill({ path: path.join(__dirname, "stage.html"), contentType: "text/html" }));
    await s.page.clock.install({ time: new Date() });
    await s.page.goto(`${url}/stage`);
    s.cdp = await context.newCDPSession(s.page);
    await s.page.evaluate((u) => new Promise((ok) => { const f = document.getElementById("app"); f.onload = ok; f.src = u; }), url);
    s.app = s.page.frame("app");
    await s.page.evaluate(() => document.fonts.ready);
    await s.page.clock.pauseAt(new Date(Date.now() + 1000));
    await s.place();
    await s.skip(300);
    return s;
  }

  // ---------- time ----------

  /** Wait, outside the film, until the backend has answered. */
  async settle() {
    for (;;) {
      if (!(await this.app.evaluate(() => window.__pending))) return;
      await new Promise((ok) => setTimeout(ok, 15));
    }
  }
  async step(ms) {
    await this.settle();
    await this.page.clock.runFor(ms);
    for (const frame of [this.page, this.app]) {
      await frame.evaluate((ms) => {
        const seen = (window.__seen ??= new WeakSet());
        for (const a of document.getAnimations()) {
          if (!seen.has(a)) { seen.add(a); a.pause(); a.currentTime = 0; continue; }
          const end = a.effect.getComputedTiming().endTime;
          const at = (a.currentTime ?? 0) + ms;
          at >= end ? a.finish() : (a.currentTime = at);
        }
      }, ms);
    }
  }
  /** Let time pass without filming. */
  async skip(ms) {
    for (let left = ms; left > 0; left -= 50) await this.step(Math.min(left, 50));
  }
  /** Skip until this holds in the app. */
  async until(fn, arg, limit = 30000) {
    for (let t = 0; t < limit; t += 50) {
      if (await this.app.evaluate(fn, arg)) return;
      await this.step(50);
      await new Promise((ok) => setTimeout(ok, 5));
    }
    throw new Error(`[${this.name}] waited too long for ${fn} ${JSON.stringify(arg) ?? ""}`);
  }
  start() {
    fs.mkdirSync(this.out, { recursive: true });
    this.file = path.join(this.out, `${this.name}.mp4`);
    this.film = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(this.draft ? FPS / 6 : FPS), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", "-threads", "1", this.file], { stdio: ["pipe", "inherit", "inherit"] });
    this.filming = true;
  }
  async frame() {
    this.frames++;
    for (const tw of [...this.tweens]) {
      tw.at = Math.min(tw.ms, tw.at + FRAME);
      tw.fn(ease(tw.at / tw.ms));
      if (tw.at >= tw.ms) { this.tweens.delete(tw); tw.done(); }
    }
    await this.step(this.frames % 3 ? 33 : 34);
    await this.place();
    if (this.compiled) { this.mark(this.compiled); this.compiled = null; }
    this.t += FRAME / 1000;
    if (!this.filming || (this.draft && this.frames % 6)) return;
    const { data } = await this.cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 93, optimizeForSpeed: true });
    if (!this.film.stdin.write(Buffer.from(data, "base64"))) await once(this.film.stdin, "drain");
  }
  async wait(ms) {
    for (let i = Math.max(1, Math.round(ms / FRAME)); i > 0; i--) await this.frame();
  }
  /** Film until this holds in the app. */
  async watch(fn, arg, limit = 12000) {
    for (let t = 0; t < limit; t += FRAME) {
      if (await this.app.evaluate(fn, arg)) return;
      await this.frame();
    }
    throw new Error(`[${this.name}] never saw ${fn} ${JSON.stringify(arg) ?? ""}`);
  }
  tween(ms, fn) {
    return new Promise((done) => this.tweens.add({ ms, at: 0, fn, done }));
  }
  async finish() {
    this.film.stdin.end();
    await once(this.film, "close");
    fs.writeFileSync(path.join(this.out, `${this.name}.json`), JSON.stringify({ length: this.frames / FPS, events: this.events }, null, 1));
    console.log(`[${this.name}] ${this.t.toFixed(1)} s`);
    await this.browser.close();
  }
  mark(type, extra = {}) {
    this.events.push({ t: this.t, type, ...extra });
  }

  // ---------- camera and mouse, in the app's own pixels ----------

  view() {
    const z = FIT * this.cam.z;
    const w = VIEW.width / z / 2, h = VIEW.height / z / 2;
    const x = clamp(this.cam.x, w, APP.width - w), y = clamp(this.cam.y, h, APP.height - h);
    return { z, left: VIEW.width / 2 - x * z, top: VIEW.height / 2 - y * z };
  }
  onStage(x, y) {
    const v = this.view();
    return [VIEW.left + v.left + x * v.z, VIEW.top + v.top + y * v.z];
  }
  async place() {
    const v = this.view();
    const [x, y] = this.onStage(this.cur.x, this.cur.y);
    const seen = x >= VIEW.left && x <= VIEW.left + VIEW.width && y >= VIEW.top && y <= VIEW.top + VIEW.height;
    await this.page.evaluate(([v, x, y, seen]) => {
      document.getElementById("cursor").style.opacity = seen ? 1 : 0;
      document.getElementById("app").style.transform = `translate(${v.left}px, ${v.top}px) scale(${v.z})`;
      document.getElementById("cursor").style.transform = `translate(${x - 5}px, ${y - 3}px)`;
    }, [v, x, y, seen]);
    if (this.moved) { this.moved = false; await this.page.mouse.move(x, y); }
  }
  /** Go closer to a place: a box, or something to find. It moves while the scene goes on. */
  async zoom(z, target, ms = 900) {
    const b = target ? await this.box(target) : { x: APP.width / 2, y: APP.height / 2, width: 0, height: 0 };
    const from = { ...this.cam };
    const to = { z, x: b.x + b.width / 2, y: b.y + b.height / 2 };
    // Start from what is really shown, not from beyond the edge.
    for (const [k, side] of [["x", APP.width], ["y", APP.height]]) {
      const half = (z) => side / z / 2;
      from[k] = clamp(from[k], half(from.z), side - half(from.z));
      to[k] = clamp(to[k], half(z), side - half(z));
    }
    return this.tween(ms, (e) => {
      // Even steps in size look like an even movement.
      this.cam.z = from.z * (to.z / from.z) ** e;
      const f = to.z === from.z ? e : (1 / this.cam.z - 1 / from.z) / (1 / to.z - 1 / from.z);
      this.cam.x = from.x + (to.x - from.x) * f;
      this.cam.y = from.y + (to.y - from.y) * f;
    });
  }
  /** Where something is: a box, a selector, or { css, text, nth, at: "end" }. */
  async box(target) {
    if (typeof target === "object" && "x" in target) return { width: 0, height: 0, ...target };
    const q = typeof target === "string" ? { css: target } : target;
    const b = await this.app.evaluate(({ css, text, nth = 0, words, exact }) => {
      const all = [...document.querySelectorAll(css)].filter((e) => e.getClientRects().length && (!text || (exact ? e.textContent.trim() === text : e.textContent.includes(text))));
      const el = all.at(nth);
      if (!el) return null;
      if (words) {
        // The place of these words in it.
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walk.nextNode()) nodes.push(walk.currentNode);
        const at = nodes.map((n) => n.data).join("").indexOf(words);
        if (at < 0) return null;
        const range = document.createRange();
        let seen = 0, started = false;
        for (const n of nodes) {
          const end = seen + n.data.length;
          if (!started && at < end) { range.setStart(n, at - seen); started = true; }
          if (started && at + words.length <= end) { range.setEnd(n, at + words.length - seen); break; }
          seen = end;
        }
        const rects = [...range.getClientRects()];
        const [a, z] = [rects[0], rects.at(-1)];
        return { x: a.x, y: a.y, width: a.width, height: a.height, end: { x: z.right, y: z.y + z.height / 2 }, start: { x: a.x, y: a.y + a.height / 2 } };
      }
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }, q);
    if (!b) throw new Error(`[${this.name}] nothing like ${JSON.stringify(target)}`);
    return b;
  }
  /** Scroll something into sight, if it is out of it. */
  async reveal(target) {
    if (typeof target === "object" && "x" in target) return;
    const { css, text, nth = 0, exact } = typeof target === "string" ? { css: target } : target;
    const scrolled = await this.app.evaluate(({ css, text, nth, exact }) => {
      const el = [...document.querySelectorAll(css)].filter((e) => e.getClientRects().length && (!text || (exact ? e.textContent.trim() === text : e.textContent.includes(text)))).at(nth);
      let box = el?.parentElement;
      while (box && !(box.scrollHeight > box.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      if (!box) return false;
      const a = el.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (a.top >= b.top && a.bottom <= b.bottom) return false;
      box.scrollTo({ top: box.scrollTop + a.top + a.height / 2 - b.top - b.height / 2, behavior: "smooth" });
      return true;
    }, { css, text, nth, exact });
    if (scrolled) await (this.filming ? this.wait(700) : this.skip(700));
  }
  async moveTo(target, ms = 600, spot) {
    await this.reveal(target);
    const b = await this.box(target);
    const to = spot ? spot(b) : { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    const from = { ...this.cur };
    const far = Math.hypot(to.x - from.x, to.y - from.y);
    let going = true;
    void this.tween(Math.max(160, Math.min(ms, 220 + far * 1.1)), (e) => {
      this.cur = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e - Math.sin(Math.PI * e) * Math.min(18, far / 14) };
      this.moved = true;
    }).then(() => (going = false));
    while (going) await this.frame();
  }
  async press(kind = "left", clicks = 1) {
    const [x, y] = this.onStage(this.cur.x, this.cur.y);
    this.mark("click");
    await this.page.evaluate(([x, y]) => {
      const r = document.createElement("div");
      r.className = "ripple";
      r.style.left = `${x}px`; r.style.top = `${y}px`;
      r.onanimationend = () => r.remove();
      document.body.append(r);
    }, [x, y]);
    await this.page.mouse.click(x, y, { button: kind, clickCount: clicks });
    await this.wait(100);
  }
  async click(target, { ms, spot, kind, clicks } = {}) {
    await this.moveTo(target, ms, spot);
    await this.wait(80);
    const [x, y] = this.onStage(this.cur.x, this.cur.y);
    if (x < VIEW.left || x > VIEW.left + VIEW.width || y < VIEW.top || y > VIEW.top + VIEW.height) throw new Error(`[${this.name}] ${JSON.stringify(target)} is outside the picture`);
    await this.press(kind, clicks);
  }
  /** Drag over words to select them. */
  async select(css, line, from, toLine, to, ms = 800) {
    await this.reveal({ css, text: line });
    const a = await this.box({ css, text: line, words: from });
    const b = await this.box({ css, text: toLine, words: to });
    await this.moveTo({ x: a.start.x, y: a.start.y }, 600);
    let p = this.onStage(this.cur.x, this.cur.y);
    this.mark("click");
    await this.page.mouse.down();
    await this.moveTo({ x: b.end.x + 1, y: b.end.y }, ms);
    p = this.onStage(this.cur.x, this.cur.y);
    await this.page.mouse.move(...p);
    await this.page.mouse.up();
    await this.wait(80);
  }

  // ---------- keyboard ----------

  async type(text, pace = 62) {
    for (const ch of text) {
      await this.page.keyboard.type(ch);
      this.mark("key", { ch, ...(this.keyboard ? { keyboard: this.keyboard } : {}) });
      this.owed = (this.owed ?? 0) + pace * (0.65 + 0.7 * Math.abs(Math.sin(this.events.length * 12.9898) % 1)) * (ch === " " ? 1.25 : 1);
      while (this.owed >= FRAME) { this.owed -= FRAME; await this.frame(); }
    }
  }
  async key(combo, label, ms = 1100) {
    if (label) {
      await this.page.evaluate((l) => (document.getElementById("keys").innerHTML = l.split(" ").map((k) => `<kbd>${k}</kbd>`).join("")), label);
      const mine = (this.badge = {});
      void this.tween(ms, () => {}).then(() => this.badge === mine && this.page.evaluate(() => (document.getElementById("keys").innerHTML = "")));
      await this.wait(120);
    }
    this.mark("key", { ch: combo.includes("Enter") ? "\n" : "x" });
    await this.page.keyboard.press(combo);
  }

  // ---------- words around the app ----------

  async caption(title, sub = "", badge = "") {
    this.mark("caption");
    this.cues.push(title);
    await this.page.evaluate(([title, sub, badge]) => {
      const words = document.getElementById("words"), b = document.getElementById("badge");
      words.innerHTML = `<b class="in"></b><span class="in" style="animation-delay:.08s"></span>`;
      words.children[0].textContent = title;
      words.children[1].textContent = sub;
      if (b.textContent !== badge) { b.textContent = badge; b.className = "in"; }
    }, [title, sub, badge]);
  }
  async card(html) {
    await this.page.evaluate((h) => { const c = document.getElementById("card"); c.innerHTML = h ?? ""; c.style.display = h ? "grid" : "none"; document.getElementById("cursor").style.display = h ? "none" : ""; }, html);
  }
}
module.exports = { Studio, APP, FPS };
