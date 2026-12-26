// The language models the AI features can use, behind one small interface:
//
// - server: Ollama, LM Studio or another OpenAI-compatible server on this computer
//   (server.ts). Found by itself when it's running.
// - builtin: an open model run by the engine that comes with the app, on the GPU where there
//   is one (builtin.svelte.ts). Downloaded once, after the user agrees.
// - webllm: a small open model run in the app's window on the GPU, with WebGPU (WebLLM).
//   Downloaded once, after the user agrees. Needs a window that has WebGPU: Windows,
//   macOS 26 or later, and the Chrome extension.
// - chrome: the model built into Chrome (Gemini Nano, through the Prompt API), in the
//   Chrome extension only.
//
// All of them keep the document on the user's computer.
import { inExtension } from "../native";
import { builtin, builtinModel } from "./builtin.svelte";
import { choose, dataUrl, runningServers, serverModel } from "./server";
import type { AiProvider, AiSettings } from "./settings";
import { gpuProblem } from "./gpu";
import { VISION_MODELS, browserVisionModel, deleteVisionModel, releaseVisionModel, visionModelDownloaded, visionModelSize } from "./vision";

export interface Turn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  system: string;
  user: string;
  /** Earlier messages of the conversation, oldest first. */
  history?: Turn[];
  /** JSON Schema the reply must follow, for models that support it. */
  schema?: object;
  /** Higher gives more varied answers; for a second try. */
  temperature?: number;
  /** Pictures to look at, as PNG or JPEG; only for a model that can see (pickVisionModel). */
  images?: Blob[];
  /** Longest reply, in tokens; for short answers such as suggestions. */
  maxTokens?: number;
  /**
   * The reply copies what's given (a table, a paragraph to correct), so the same words may
   * come again and again, and small print matters more than speed.
   */
  exact?: boolean;
  /** Told the reply so far, by models that can show it. */
  onText?: (soFar: string) => void;
  signal?: AbortSignal;
}

export type Readiness =
  | { state: "ready" }
  /** Usable after a download; `size` describes it for the user. */
  | { state: "download"; size: string }
  /** The browser is fetching the model already. */
  | { state: "downloading" }
  | { state: "unavailable"; reason: string };

export interface Model {
  id: Exclude<AiProvider, "auto">;
  name: string;
  readiness(): Promise<Readiness>;
  /** Download or load the model. `progress` gets 0..1 when known. */
  prepare(progress: (fraction: number | null, text?: string) => void): Promise<void>;
  chat(req: ChatRequest): Promise<string>;
  /** Whether it can look at pictures; without this, it can if pickVisionModel gave it. */
  sees?(): Promise<boolean>;
  /** The address of the server that has it. */
  base?: string;
}

/** Models offered for running in the browser, smallest first. (0.5B was tried: it ignores the answer format.) */
export const BROWSER_MODELS = [
  { id: "Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC", name: "Qwen2.5 Coder 1.5B", size: "about 900 MB", note: "Recommended" },
  { id: "Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC", name: "Qwen2.5 Coder 3B", size: "about 1.7 GB", note: "Best fixes; needs a stronger GPU" },
] as const;

// ---- Chrome's built-in model ------------------------------------------

interface LanguageModelSession {
  prompt(input: string | object[], options?: { signal?: AbortSignal; responseConstraint?: object }): Promise<string>;
  promptStreaming?(input: string | object[], options?: { signal?: AbortSignal }): ReadableStream<string>;
  destroy(): void;
}
interface LanguageModelApi {
  availability(options?: object): Promise<"unavailable" | "downloadable" | "downloading" | "available">;
  create(options?: object): Promise<LanguageModelSession>;
}
const languageModel = () => (inExtension ? (globalThis as { LanguageModel?: LanguageModelApi }).LanguageModel : undefined);
const TEXT_IO = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
const IMAGE_IO = { expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }], expectedOutputs: [{ type: "text", languages: ["en"] }] };

function chromeModelFor(io: typeof TEXT_IO | typeof IMAGE_IO): Model {
  const sees = io === IMAGE_IO;
  return {
    id: "chrome",
    name: "Chrome's built-in model",
    async readiness() {
      const api = languageModel();
      if (!api) return { state: "unavailable", reason: "This browser has no built-in model (it needs Chrome 138 or later on a supported computer)." };
      const a = await api.availability(io).catch(() => "unavailable" as const);
      if (a === "available") return { state: "ready" };
      if (a === "downloading") return { state: "downloading" };
      if (a === "downloadable") return { state: "download", size: "a one-time download by Chrome, shared with every site that uses it" };
      return { state: "unavailable", reason: sees ? "Chrome's built-in model can't look at images on this computer." : "Chrome's built-in model isn't available on this computer." };
    },
    async prepare(progress) {
      const api = languageModel();
      if (!api) throw "Chrome's built-in model isn't available";
      const session = await api.create({
        ...io,
        monitor(m: EventTarget) {
          m.addEventListener("downloadprogress", (e) => progress((e as ProgressEvent).loaded));
        },
      });
      session.destroy();
    },
    async chat({ system, user, history = [], schema, images, onText, signal }) {
      const api = languageModel();
      if (!api) throw "Chrome's built-in model isn't available";
      const session = await api.create({ ...(images?.length ? IMAGE_IO : TEXT_IO), initialPrompts: [{ role: "system", content: system }, ...history], signal });
      try {
        const input = images?.length
          ? [{ role: "user", content: [{ type: "text", value: user }, ...images.map((value) => ({ type: "image", value }))] }]
          : user;
        if (onText && !schema && session.promptStreaming) {
          const reader = session.promptStreaming(input, { signal }).getReader();
          let soFar = "";
          for (let part = await reader.read(); !part.done; part = await reader.read()) onText((soFar += part.value));
          return soFar;
        }
        return await session.prompt(input, { signal, responseConstraint: schema });
      } finally {
        session.destroy();
      }
    },
  };
}

const chromeModel = chromeModelFor(TEXT_IO);
const chromeVisionModel = chromeModelFor(IMAGE_IO);

// ---- A model run with WebGPU ------------------------------------------

type WebLlm = typeof import("@mlc-ai/web-llm");
let webllmModule: Promise<WebLlm> | null = null;
// WebLLM is large; load it only when this model is used.
const loadWebLlm = () => (webllmModule ??= import("@mlc-ai/web-llm"));

let engine: { id: string; engine: Promise<import("@mlc-ai/web-llm").MLCEngine> } | null = null;
let generating = 0;
/** Whether the in-browser model is answering something (one request at a time). */
export const webllmBusy = () => generating > 0;

function webllmModel(model: string): Model {
  const info = BROWSER_MODELS.find((m) => m.id === model);
  const load = (progress: (f: number | null, text?: string) => void) => {
    if (engine?.id !== model) {
      const previous = engine;
      engine = {
        id: model,
        engine: (async () => {
          if (previous) await previous.engine.then((e) => e.unload()).catch(() => {});
          const { CreateMLCEngine } = await loadWebLlm();
          return CreateMLCEngine(model, { initProgressCallback: (r) => progress(r.progress, r.text) });
        })(),
      };
      engine.engine.catch(() => (engine = null));
    }
    return engine.engine;
  };
  return {
    id: "webllm",
    name: info?.name ?? model,
    async readiness() {
      const problem = await gpuProblem();
      if (problem) return { state: "unavailable", reason: problem };
      if (engine?.id === model) return { state: "ready" };
      const { hasModelInCache } = await loadWebLlm();
      return (await hasModelInCache(model).catch(() => false)) ? { state: "ready" } : { state: "download", size: info?.size ?? "a large download" };
    },
    async prepare(progress) {
      await load(progress);
    },
    async chat({ system, user, history = [], schema, images, temperature = 0.2, maxTokens = 1024, onText, signal }) {
      const e = await load(() => {});
      const content = images?.length
        ? [{ type: "text" as const, text: user }, ...(await Promise.all(images.map(dataUrl))).map((url) => ({ type: "image_url" as const, image_url: { url } }))]
        : user;
      if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
      const stop = () => e.interruptGenerate();
      signal?.addEventListener("abort", stop);
      generating++;
      try {
        const request = {
          // Vision models take no system message: it goes in front of the request instead.
          messages: images?.length
            ? [{ role: "user", content: Array.isArray(content) ? [{ type: "text" as const, text: `${system}\n\n${user}` }, ...content.slice(1)] : content }]
            : [{ role: "system", content: system }, ...history, { role: "user", content }],
          temperature,
          max_tokens: maxTokens,
          response_format: schema ? { type: "json_object", schema: JSON.stringify(schema) } : undefined,
        } satisfies import("@mlc-ai/web-llm").ChatCompletionRequest;
        if (onText) {
          let soFar = "";
          for await (const part of await e.chat.completions.create({ ...request, stream: true })) onText((soFar += part.choices[0]?.delta?.content ?? ""));
          if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
          return soFar;
        }
        const reply = await e.chat.completions.create(request);
        if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
        return reply.choices[0]?.message?.content ?? "";
      } finally {
        generating--;
        signal?.removeEventListener("abort", stop);
      }
    },
  };
}

/** A model downloaded into this browser, which Settings can delete. */
export interface Downloaded {
  id: string;
  name: string;
  /** What it's used for, in words. */
  use: string;
  /** Its size on disk, in words. */
  size: string;
}

const inWords = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);

/** The browser models that are downloaded, for fixes and for figures. */
export async function downloadedModels(): Promise<Downloaded[]> {
  const out: Downloaded[] = [];
  const { hasModelInCache } = await loadWebLlm();
  for (const m of BROWSER_MODELS) {
    if (await hasModelInCache(m.id).catch(() => false)) out.push({ id: m.id, name: m.name, use: "AI Fix", size: m.size });
  }
  for (const m of VISION_MODELS) {
    if (!(await visionModelDownloaded(m.id).catch(() => false))) continue;
    const bytes = await visionModelSize(m.id).catch(() => 0);
    out.push({ id: m.id, name: m.name, use: "Pictures and writing", size: bytes ? inWords(bytes) : m.size });
  }
  return out;
}

/** Delete a downloaded model, whichever kind it is. */
export async function deleteDownloaded(id: string) {
  if (VISION_MODELS.some((m) => m.id === id)) await deleteVisionModel(id);
  else await deleteBrowserModel(id);
}

/** Take the models off the GPU, once they've stopped; what's downloaded stays. */
export async function releaseModels() {
  const before = engine;
  engine = null;
  await Promise.all([before?.engine.then((e) => e.unload()).catch(() => {}), releaseVisionModel(), builtin.release()]);
}

/** Remove a downloaded browser model from the cache. */
export async function deleteBrowserModel(model: string) {
  if (engine?.id === model) {
    await engine.engine.then((e) => e.unload()).catch(() => {});
    engine = null;
  }
  const { deleteModelAllInfoInCache } = await loadWebLlm();
  await deleteModelAllInfoInCache(model);
}

// ---- Choosing one -----------------------------------------------------

export function modelFor(s: AiSettings, provider: AiProvider = s.provider): Model | null {
  switch (provider) {
    case "chrome": return chromeModel;
    case "builtin": return builtinModel(s.builtinModel);
    case "webllm": return webllmModel(s.model);
    case "server": return serverModel(s.serverUrl, s.serverModel);
    case "auto": return null;
  }
}

/** What Ollama is asked to download for pictures, when nothing else can look at them. */
const OLLAMA_VISION = "qwen2.5vl:3b";

/** A model that a server running on this computer has already. */
async function servedModel(s: AiSettings, pictures: boolean): Promise<Model | null> {
  for (const server of await runningServers(s.serverUrl)) {
    const name = choose(server, pictures ? s.serverVisionModel : s.serverModel, pictures);
    if (name) return serverModel(server.base, name);
  }
  return null;
}

/** With no model at hand, Ollama can download one, if it's running. */
async function ollamaModel(s: AiSettings, pictures: boolean): Promise<Model | null> {
  const ollama = (await runningServers(s.serverUrl)).find((server) => server.name === "Ollama");
  return ollama ? serverModel(ollama.base, pictures ? s.serverVisionModel || OLLAMA_VISION : s.serverModel) : null;
}

const stateOf = async (m: Model) => (await m.readiness().catch(() => null))?.state ?? "unavailable";
const isReady = async (m: Model) => (await stateOf(m)) === "ready";

/**
 * For "auto": a model that's ready (one the user downloaded into the app, Chrome's own, one in
 * a server on this computer, then one run in the window), else one that can be downloaded.
 */
async function automatic(s: AiSettings, pictures: boolean): Promise<Model> {
  const app = builtinModel(s.builtinModel);
  const inApp = await stateOf(app);
  if (inApp === "ready") return pictures ? thatSees(s, app) : app;
  const chrome = pictures ? chromeVisionModel : chromeModel;
  const own = pictures ? browserVisionModel(s.visionModel) : webllmModel(s.model);
  const builtIn = await stateOf(chrome);
  if (builtIn === "ready") return chrome;
  const served = await servedModel(s, pictures);
  if (served) return served;
  const inWindow = await stateOf(own);
  if (inWindow === "ready") return own;
  if (inApp !== "unavailable") return app;
  if (builtIn !== "unavailable") return chrome;
  if (inWindow !== "unavailable") return own;
  return (await ollamaModel(s, pictures)) ?? own;
}

/** The user's own model for pictures too if it can see, else one that can and is there already. */
async function thatSees(s: AiSettings, own: Model): Promise<Model> {
  if ((await own.sees?.()) !== false) return own;
  const served = await servedModel(s, true);
  if (served) return served;
  const app = builtinModel("");
  return (await isReady(app)) ? app : own;
}

/**
 * A model that can look at images, for describing figures. With a server, its vision model if
 * one is named, else the model for text if it sees, else another that's on this computer.
 */
export async function pickVisionModel(s: AiSettings): Promise<Model | null> {
  if (!s.enabled) return null;
  switch (s.provider) {
    case "server": return s.serverVisionModel ? serverModel(s.serverUrl, s.serverVisionModel) : thatSees(s, serverModel(s.serverUrl, s.serverModel));
    case "chrome": return chromeVisionModel;
    case "builtin": return thatSees(s, builtinModel(s.builtinModel));
    case "webllm": return browserVisionModel(s.visionModel);
    case "auto": return automatic(s, true);
  }
}

/** Whether a model for pictures can be used now and really sees them. */
export async function canSee(s: AiSettings, m: Model): Promise<boolean> {
  // The one the user named for pictures is taken to see.
  const named = m.id === "server" && s.serverVisionModel === m.name;
  return (named || (await m.sees?.()) !== false) && isReady(m);
}

/** The model to use for text. */
export async function pickModel(s: AiSettings): Promise<Model | null> {
  if (!s.enabled) return null;
  return modelFor(s) ?? automatic(s, false);
}

/**
 * A model for writing (suggestions, grammar): the usual one, or the vision model when that's
 * the one that's downloaded. It writes text too, so nothing more has to be fetched.
 */
export async function pickWriter(s: AiSettings): Promise<Model | null> {
  const usual = await pickModel(s);
  if (!usual || (s.provider !== "auto" && s.provider !== "webllm") || (await isReady(usual))) return usual;
  const vision = browserVisionModel(s.visionModel);
  return (await isReady(vision)) ? vision : usual;
}

/**
 * A model for answering questions about the project. Of the ones run in the window, the vision
 * model is the larger and made for talking rather than code, so it goes first when it's there.
 */
export async function pickAnswerer(s: AiSettings): Promise<Model | null> {
  const usual = await pickWriter(s);
  if (usual?.id !== "webllm") return usual;
  const vision = browserVisionModel(s.visionModel);
  return (await isReady(vision)) ? vision : usual;
}
