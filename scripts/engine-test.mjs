// Asks a built-in model a question, through a built app and the engine that came with it:
//
//   node scripts/engine-test.mjs path/to/the/app's/program
//
// It drives the app as the Chrome extension does, with JSON messages over stdin and stdout,
// and downloads the smallest model (1.9 GB) into a temporary folder.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MODEL = "qwen3.5-2b";
const home = mkdtempSync(join(tmpdir(), "typetotex-engine-"));
const env = { ...process.env, HOME: home, XDG_DATA_HOME: home, LOCALAPPDATA: home, APPDATA: home };
const app = spawn(process.argv[2], ["chrome-extension://test/"], { env, stdio: ["pipe", "pipe", "inherit"] });

const waiting = new Map();
let buffer = Buffer.alloc(0);
let told = 0;
app.stdout.on("data", (d) => {
  buffer = Buffer.concat([buffer, d]);
  while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32LE(0)) {
    const end = 4 + buffer.readUInt32LE(0);
    const msg = JSON.parse(buffer.subarray(4, end));
    buffer = buffer.subarray(end);
    if (msg.event === "model-progress" && msg.payload.done - told > 4e8) console.log(`${Math.round((told = msg.payload.done) / 1e6)} MB`);
    waiting.get(msg.id)?.(msg);
  }
});
app.on("exit", (code) => {
  if (code === 0 && !waiting.size) return;
  console.error(`The app ended with ${code}`);
  process.exit(1);
});

let id = 0;
async function call(cmd, args = {}) {
  const message = Buffer.from(JSON.stringify({ id: ++id, cmd, args }));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(message.length);
  const mine = id;
  const reply = await new Promise((done) => {
    waiting.set(mine, done);
    app.stdin.write(Buffer.concat([length, message]));
  });
  waiting.delete(mine);
  if ("err" in reply) throw new Error(`${cmd}: ${reply.err}`);
  return reply.ok;
}

try {
  const { available, memory } = await call("engine_info");
  console.log(`Engine: ${available}, memory: ${memory} GB`);
  if (!available) throw new Error("The app has no engine");
  await call("model_download", { id: MODEL });
  console.time("Started in");
  const base = await call("engine_start", { id: MODEL });
  console.timeEnd("Started in");
  const messages = [{ role: "user", content: "Which LaTeX command makes text bold? Reply with the command only." }];
  console.time("Answered in");
  const reply = await call("ai_request", { id: "test", url: `${base}/chat/completions`, body: JSON.stringify({ messages, max_tokens: 40, temperature: 0 }) });
  console.timeEnd("Answered in");
  const { choices, timings } = JSON.parse(reply.body);
  console.log(`${choices[0].message.content} (${timings?.predicted_per_second?.toFixed(1)} tokens a second)`);
  if (!/\\text(bf|strong)|\\bf/.test(choices[0].message.content)) throw new Error("That isn't the answer");
  await call("engine_stop");
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  app.stdin.end();
  await new Promise((done) => setTimeout(done, 1000));
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  process.exit();
}
