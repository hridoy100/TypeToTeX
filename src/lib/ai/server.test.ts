import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pickModel, pickVisionModel } from "./models";
import { EventText, choose, forgetServers, isLocal, remote, sees, serverModel } from "./server";
import { DEFAULT_AI } from "./settings";

/** Servers by port: what each has, and whether it's Ollama. */
let servers: Record<number, { models: string[]; ollama?: boolean }> = {};
let asked: Array<{ url: string; body: any }> = [];
beforeEach(() => {
  forgetServers();
  servers = {};
  asked = [];
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    const server = servers[Number(new URL(url).port)];
    if (!server) throw new TypeError("connection refused");
    if (init?.body) asked.push({ url, body: JSON.parse(init.body) });
    if (url.endsWith("/v1/models")) return Response.json({ data: server.models.map((id) => ({ id })) });
    if (url.endsWith("/api/version")) return server.ollama ? Response.json({ version: "0.9" }) : Response.json({ error: "Unexpected endpoint" });
    if (url.endsWith("/api/pull")) {
      server.models.push(JSON.parse(init!.body!).model);
      return new Response('{"status":"pulling manifest"}\n{"status":"pulling","total":4000000,"completed":1000000}\n{"status":"success"}');
    }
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
});

describe("choosing a model", () => {
  it("takes the one named in Settings, with or without its tag", () => {
    expect(choose(["x-coder", "llama3.2:latest"], "llama3.2", false)).toBe("llama3.2:latest");
  });
  it("knows which can see", () => {
    expect(["qwen2.5vl:3b", "qwen3-vl-4b", "gemma3:4b", "llava:7b", "llama3.2-vision", "moondream"].every(sees)).toBe(true);
    expect(["qwen2.5-coder:7b", "gemma3:1b", "gemma3n:e4b", "llama3.2"].some(sees)).toBe(false);
    expect(choose(["qwen2.5-coder:7b"], "", true)).toBeNull();
  });
});

it("reads a streamed reply cut at odd places", () => {
  const reply = `data: {"choices":[{"delta":{"role":"assistant"}}]}\n\ndata: {"choices":[{"delta":{"content":"Hé"}}]}\n\ndata: {"choices":[{"delta":{"content":"llo"}}]}\n\ndata: [DONE]`;
  const events = new EventText();
  for (let i = 0; i < reply.length; i += 7) events.add(reply.slice(i, i + 7));
  expect(events.end()).toBe("Héllo");
  expect(() => new EventText().add('data: {"error":{"message":"out of memory"}}\n')).toThrow("out of memory");
});
