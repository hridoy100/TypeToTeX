// Runs the app's own backend for the demo video, as the Chrome extension does: JSON
// messages over stdin and stdout. Answers of the AI models are kept in a folder, so a
// scene can be recorded again without asking the model twice.
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const BINARY = path.join(__dirname, "../../src-tauri/target/debug/typetotex");
const ID = "app.typetotex.editor";
const ENGINE = "http://127.0.0.1:9/v1";

class Host {
  /** `login`: a user of the stand-in GitHub at `github`, or null when signed out. */
  constructor({ home, login = null, github = null, settings = {}, answers }) {
    this.answers = answers;
    this.onEvent = () => {};
    fs.rmSync(path.join(home, ".config"), { recursive: true, force: true });
    const config = path.join(home, ".config", ID);
    fs.mkdirSync(config, { recursive: true });
    if (login) fs.writeFileSync(path.join(config, "github.json"), JSON.stringify({ token: `token-${login}`, login }));
    fs.writeFileSync(path.join(config, "settings.json"), JSON.stringify(settings));
    const none = "127.0.0.1,localhost";
    const env = { ...process.env, HOME: home, NO_PROXY: none, no_proxy: none, XDG_DATA_HOME: process.env.MODELS_HOME ?? path.join(process.env.HOME, ".local/share"), ...(github ? { TYPETOTEX_GITHUB_API: github.url } : {}) };
    delete env.XDG_CONFIG_HOME;
    this.process = spawn(BINARY, ["chrome-extension://demo/"], { env, stdio: ["pipe", "pipe", "inherit"] });
    this.waiting = new Map();
    this.parts = new Map();
    this.pieces = new Map();
    this.nextId = 1;
    let buffer = Buffer.alloc(0);
    this.process.stdout.on("data", (d) => {
      buffer = Buffer.concat([buffer, d]);
      while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32LE(0)) {
        const end = 4 + buffer.readUInt32LE(0);
        this.receive(JSON.parse(buffer.subarray(4, end)));
        buffer = buffer.subarray(end);
      }
    });
  }

  receive(msg) {
    if (msg.event === "ai-chunk") return void this.pieces.get(msg.payload.id)?.push([Date.now(), msg.payload.text]);
    if (msg.event) return void this.onEvent(msg.event, msg.payload);
    if (msg.part !== undefined) {
      const got = [...(this.parts.get(msg.id) ?? []), msg.data];
      this.parts.set(msg.id, got);
      if (got.length === msg.parts) this.receive(JSON.parse(got.join("")));
      return;
    }
    const { ok, fail } = this.waiting.get(msg.id);
    this.waiting.delete(msg.id);
    "err" in msg ? fail(new Error(msg.err)) : ok(msg.ok);
  }

  call(cmd, args = {}) {
    if (cmd === "ai_request") return this.ask(args);
    // The engine is only started for a question that has no answer yet.
    if (cmd === "engine_start") return ENGINE;
    return this.send(cmd, args);
  }
  send(cmd, args) {
    const id = this.nextId++;
    const body = Buffer.from(JSON.stringify({ id, cmd, args }));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(body.length);
    this.process.stdin.write(Buffer.concat([size, body]));
    return new Promise((ok, fail) => this.waiting.set(id, { ok, fail }));
  }

  /** A model's whole answer, with the pieces it came in and when. */
  async ask({ id, url, body }) {
    if (!body) return this.send("ai_request", { id, url, body });
    const file = path.join(this.answers, createHash("sha1").update(body).digest("hex") + ".json");
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
    this.pieces.set(id, []);
    if (url.startsWith(ENGINE)) url = url.replace(ENGINE, await this.send("engine_start", { id: JSON.parse(body).model }));
    const began = Date.now();
    const reply = await this.send("ai_request", { id, url, body });
    const answer = { ...reply, took: Date.now() - began, pieces: this.pieces.get(id).map(([at, text]) => [at - began, text]), asked: JSON.parse(body).messages.map((m) => (typeof m.content === "string" ? m.content : "(picture)")) };
    if (reply.status === 200) fs.writeFileSync(file, JSON.stringify(answer, null, 1));
    return answer;
  }

  async edit(file, change) {
    const expected = await this.call("read_file", { path: file });
    return this.call("save_file", { path: file, expected, contents: change(expected) });
  }
  close() {
    this.process.stdin.end();
    this.process.kill();
  }
}
module.exports = { Host };
