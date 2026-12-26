// Drives the TypeToTeX backend the way the Chrome extension does: JSON messages
// over stdin and stdout. Each Person has their own settings, sign-in and folders.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BINARY = fileURLToPath(new URL("../../src-tauri/target/debug/typetotex", import.meta.url));

export class Person {
  constructor(login, github) {
    this.login = login;
    this.home = mkdtempSync(join(tmpdir(), `typetotex-${login}-`));
    // Where Linux and macOS keep the app's settings.
    for (const dir of [".config", "Library/Application Support"]) {
      const config = join(this.home, dir, "app.typetotex.editor");
      mkdirSync(config, { recursive: true });
      writeFileSync(join(config, "github.json"), JSON.stringify({ token: `token-${login}`, login }));
    }
    const env = { ...process.env, HOME: this.home, TYPETOTEX_GITHUB_API: github.url, TYPETOTEX_RELAY: "none", NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1" };
    delete env.XDG_CONFIG_HOME;
    this.process = spawn(BINARY, ["chrome-extension://test/"], { env, stdio: ["pipe", "pipe", "inherit"] });
    this.waiting = new Map();
    this.parts = new Map();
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
    if (msg.event) return this.onEvent?.(msg.event, msg.payload);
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
    const id = this.nextId++;
    const body = Buffer.from(JSON.stringify({ id, cmd, args }));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(body.length);
    this.process.stdin.write(Buffer.concat([size, body]));
    return new Promise((ok, fail) => this.waiting.set(id, { ok, fail }));
  }
  collab(cmd, args = {}) {
    return this.call("collab", { cmd, args });
  }
  sync() {
    return this.call("github_sync");
  }
  read(path) {
    return this.call("read_file", { path });
  }
  async edit(path, change) {
    const expected = await this.read(path);
    return this.call("save_file", { path, expected, contents: change(expected) });
  }

  /** A new project folder with these files, opened. */
  async project(name, files) {
    const root = join(this.home, name);
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(join(root, p, ".."), { recursive: true });
      writeFileSync(join(root, p), text);
    }
    await this.call("open_project", { path: root });
    return root;
  }

  close() {
    this.process.kill();
    rmSync(this.home, { recursive: true, force: true });
  }
}
