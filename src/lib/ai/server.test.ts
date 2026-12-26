import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pickModel, pickVisionModel } from "./models";
import { EventText, choose, forgetServers, isLocal, remote, runningServers, sees, serverModel, usable, type Server } from "./server";
import { DEFAULT_AI } from "./settings";

/** Servers by port: what each has, and whether it's Ollama. */
let servers: Record<number, { models: string[]; ollama?: boolean; tags?: object[]; studio?: object[]; reply?: (body: any) => Response }> = {};
let asked: Array<{ url: string; body: any }> = [];
beforeEach(() => {
  forgetServers();
  servers = {};
  asked = [];
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    const server = servers[Number(new URL(url).port)];
    if (!server) throw new TypeError("connection refused");
    if (init?.body) asked.push({ url, body: JSON.parse(init.body) });
    if (url.endsWith("/api/v1/models")) return Response.json(server.studio ? { models: server.studio } : { error: "Unexpected endpoint" });
    if (url.endsWith("/v1/models")) return Response.json({ data: server.models.map((id) => ({ id })) });
    if (url.endsWith("/api/version")) return server.ollama ? Response.json({ version: "0.9" }) : Response.json({ error: "Unexpected endpoint" });
    if (url.endsWith("/api/tags") && server.tags) return Response.json({ models: server.tags });
    if (url.endsWith("/api/pull")) {
      server.models.push(JSON.parse(init!.body!).model);
      return new Response('{"status":"pulling manifest"}\n{"status":"pulling","total":4000000,"completed":1000000}\n{"status":"success"}');
    }
    if (init?.body && server.reply) return server.reply(JSON.parse(init.body));
    return Response.json({ choices: [{ message: { content: "Hello" } }] });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("model servers", () => {
  it("allows only this computer", () => {
    expect(["http://localhost:11434/v1", "http://127.0.0.1:1234/v1", "http://[::1]:80"].every(isLocal)).toBe(true);
    expect(["https://api.example.com/v1", "http://localhost.example.com", "file:///x", "not a url"].some(isLocal)).toBe(false);
  });
  it("finds LM Studio by itself, and a model that sees for pictures", async () => {
    servers[1234] = { models: ["text-embedding-nomic", "qwen2.5-vl-3b-instruct", "qwen2.5-coder-7b-instruct"] };
    expect((await pickModel(DEFAULT_AI))?.name).toBe("qwen2.5-coder-7b-instruct");
    const eyes = await pickVisionModel(DEFAULT_AI);
    expect([eyes?.name, (await eyes!.readiness()).state]).toEqual(["qwen2.5-vl-3b-instruct", "ready"]);
  });
  it("offers to have Ollama download a model when there's none, and says how far it is", async () => {
    servers[11434] = { models: [], ollama: true };
    const model = (await pickModel(DEFAULT_AI))!;
    expect([model.name, (await model.readiness()).state]).toEqual([DEFAULT_AI.serverModel, "download"]);
    const seen: Array<number | null> = [];
    await model.prepare((f) => seen.push(f));
    expect(seen).toContain(0.25);
    expect((await model.readiness()).state).toBe("ready");
  });
  it("says what to install when nothing can run a model", async () => {
    const r = await (await pickModel(DEFAULT_AI))!.readiness();
    expect(r.state === "unavailable" && r.reason).toMatch(/Ollama/);
  });
  it("never uses a model that runs elsewhere", async () => {
    servers[11434] = { models: ["gpt-oss:120b-cloud"], ollama: true };
    expect((await pickModel(DEFAULT_AI))?.name).toBe(DEFAULT_AI.serverModel);
    expect(remote("kimi-k2:cloud")).toBe(true);
    expect((await serverModel("http://localhost:11434/v1", "gpt-oss:120b-cloud").readiness()).state).toBe("unavailable");
  });
  it("names what the server has when the model isn't there", async () => {
    servers[1234] = { models: ["a", "b"] };
    const r = await serverModel("http://localhost:1234/v1/", "c").readiness();
    expect(r.state === "unavailable" && r.reason).toContain("It has a, b.");
  });
  it("reads a reply from a server that doesn't stream", async () => {
    servers[1234] = { models: ["a"] };
    expect(await serverModel("http://localhost:1234/v1", "a").chat({ system: "s", user: "u" })).toBe("Hello");
    expect(asked[0].body).toMatchObject({ model: "a", stream: true });
  });
  it("goes by what the server says a model can do", async () => {
    servers[11434] = { ollama: true, models: ["mine", "eyes", "vectors"], tags: [{ name: "mine", size: 4e10, capabilities: ["completion"] }, { name: "eyes", size: 1, capabilities: ["completion", "vision"] }, { name: "vectors", size: 1, capabilities: ["embedding"] }] };
    servers[1234] = { models: ["big"], studio: [{ key: "big", type: "llm", size_bytes: 7, capabilities: { vision: true, reasoning: { allowed_options: ["off", "on"] } } }] };
    const [ollama, studio] = await runningServers(DEFAULT_AI.serverUrl);
    expect([ollama.name, usable(ollama)]).toEqual(["Ollama", [{ name: "mine", size: 4e10, sees: false, chats: true }, { name: "eyes", size: 1, sees: true, chats: true }]]);
    expect([studio.name, studio.models]).toEqual(["LM Studio", [{ name: "big", size: 7, sees: true, chats: true, calm: true }]]);
    // A model for text only leaves pictures to one that sees.
    const s = { ...DEFAULT_AI, provider: "server" as const, serverModel: "mine" };
    expect([(await pickModel(s))?.name, (await pickVisionModel(s))?.name]).toEqual(["mine", "eyes"]);
    expect((await pickVisionModel({ ...s, serverUrl: "http://localhost:1234/v1", serverModel: "big" }))?.name).toBe("big");
  });
  it("gives Ollama's models more room and keeps them from thinking", async () => {
    servers[11434] = { ollama: true, models: ["m"], reply: () => new Response('{"message":{"content":"He"},"done":false}\n{"message":{"content":"y"},"done":true,"done_reason":"stop"}\n') };
    const seen: string[] = [];
    const image = new Blob(["x"], { type: "image/png" });
    expect(await serverModel(DEFAULT_AI.serverUrl, "m").chat({ system: "s", user: "u", maxTokens: 40, images: [image], onText: (t) => seen.push(t) })).toBe("Hey");
    expect(seen.at(-1)).toBe("Hey");
    expect(asked[0].url).toBe("http://localhost:11434/api/chat");
    expect(asked[0].body).toMatchObject({ think: false, options: { num_ctx: 8192, num_predict: 40 }, messages: [{ role: "system" }, { content: "u", images: ["eA=="] }] });
  });
  it("gives a model that has to think the room for it", async () => {
    servers[1234] = { models: ["thinker"], reply: ({ max_tokens }) => Response.json({ choices: [{ message: { content: max_tokens > 1000 ? "<think>Hm.</think>\n\nYes" : "<think>Hm" }, finish_reason: max_tokens > 1000 ? "stop" : "length" }] }) };
    const model = serverModel("http://localhost:1234/v1", "thinker");
    expect(await model.chat({ system: "s", user: "u", maxTokens: 40 })).toBe("Yes");
    expect(await model.chat({ system: "s", user: "u", maxTokens: 40 })).toBe("Yes");
    expect(asked.map((a) => a.body.max_tokens)).toEqual([40, 2040, 2040]);
  });
  it("asks again without what a server doesn't take", async () => {
    servers[1234] = { models: ["m"], studio: [{ key: "m", type: "llm", capabilities: { reasoning: { allowed_options: ["off"] } } }], reply: (b) => (b.reasoning_effort ? Response.json({ error: "unknown field reasoning_effort" }, { status: 400 }) : b.response_format ? Response.json({ error: "no" }, { status: 400 }) : Response.json({ choices: [{ message: { content: "{}" } }] })) };
    expect(await serverModel("http://localhost:1234/v1", "m").chat({ system: "s", user: "u", schema: {} })).toBe("{}");
    expect(asked.length).toBe(3);
  });
});

describe("choosing a model", () => {
  const server = (...names: string[]): Server => ({ base: "", name: "Ollama", models: names.map((name) => ({ name, sees: sees(name), chats: true })) });
  it("takes the one named in Settings, with or without its tag", () => {
    expect(choose(server("x-coder", "llama3.2:latest"), "llama3.2", false)).toBe("llama3.2:latest");
  });
  it("knows which can see", () => {
    expect(["qwen2.5vl:3b", "qwen3-vl-4b", "gemma3:4b", "llava:7b", "llama3.2-vision", "moondream"].every(sees)).toBe(true);
    expect(["qwen2.5-coder:7b", "gemma3:1b", "gemma3n:e4b", "llama3.2"].some(sees)).toBe(false);
    expect(choose(server("qwen2.5-coder:7b"), "", true)).toBeNull();
  });
});

it("reads a streamed reply cut at odd places", () => {
  const reply = `data: {"choices":[{"delta":{"role":"assistant"}}]}\n\ndata: {"choices":[{"delta":{"content":"Hé"}}]}\n\ndata: {"choices":[{"delta":{"content":"llo"}}]}\n\ndata: [DONE]`;
  const events = new EventText();
  for (let i = 0; i < reply.length; i += 7) events.add(reply.slice(i, i + 7));
  expect(events.end()).toBe("Héllo");
  expect(() => new EventText().add('data: {"error":{"message":"out of memory"}}\n')).toThrow("out of memory");
});
