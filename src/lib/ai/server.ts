// A model server on this computer: Ollama, LM Studio, or another that speaks OpenAI's
// protocol. TypeToTeX finds the first two by themselves, and can have Ollama download a model.
import { localRequest } from "../api";
import type { ChatRequest, Model } from "./models";

export const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/** Where Ollama and LM Studio listen unless told otherwise. */
export const USUAL_SERVERS = ["http://localhost:11434/v1", "http://localhost:1234/v1"];

/** A model that a server has. */
export interface Served {
  name: string;
  /** Whether it can look at pictures: as the server says, else going by its name. */
  sees: boolean;
  /** Whether it holds a conversation. */
  chats: boolean;
  /** Its size in bytes, where the server says. */
  size?: number;
  /** Whether the server can have it answer without thinking first, where it says. */
  calm?: boolean;
}

export interface Server {
  /** Its address, ending in /v1 as a rule. */
  base: string;
  name: "Ollama" | "LM Studio" | "Model server";
  models: Served[];
}

const tidy = (url: string) => url.trim().replace(/\/+$/, "");

export function isLocal(url: string): boolean {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

const json = async (url: string) => {
  const r = await localRequest(url);
  if (r.status !== 200) throw `The server answered ${r.status}.`;
  return JSON.parse(r.body);
};

const seen = new Map<string, { at: number; server: Promise<Server | null> }>();
/** Look again at what servers have, after a download or when the user asks. */
export const forgetServers = () => seen.clear();

/** The server at an address, or null when none answers. Remembered for a few seconds. */
export function serverAt(url: string): Promise<Server | null> {
  const base = tidy(url);
  const known = seen.get(base);
  if (known && Date.now() - known.at < 10_000) return known.server;
  const server = (async () => {
    if (!isLocal(base)) return null;
    const list = await json(`${base}/models`).catch(() => null);
    if (!list) return null;
    const names = ((list.data ?? []) as Array<{ id?: unknown }>).map((m) => m.id).filter((id): id is string => typeof id === "string");
    const root = base.replace(/\/v1$/, "");
    const [version, own] = await Promise.all([json(`${root}/api/version`).catch(() => null), json(`${root}/api/v1/models`).catch(() => null)]);
    const ollama = typeof version?.version === "string";
    const studio = Array.isArray(own?.models);
    const more = ollama ? ollamaModels(await json(`${root}/api/tags`).catch(() => null)) : studio ? studioModels(own) : new Map<string, Partial<Served>>();
    const models = names.map((name) => ({ name, sees: sees(name), chats: !other(name), ...more.get(name) }));
    return { base, name: ollama ? "Ollama" : studio ? "LM Studio" : "Model server", models } satisfies Server;
  })();
  seen.set(base, { at: Date.now(), server });
  return server;
}

/** What Ollama says about its models. Older versions leave out what each can do. */
function ollamaModels(list: any): Map<string, Partial<Served>> {
  return new Map(((list?.models ?? []) as any[]).map((m) => {
    const can = Array.isArray(m.capabilities) ? (m.capabilities as string[]) : null;
    return [m.name, { size: m.size, ...(can?.length ? { sees: can.includes("vision"), chats: can.includes("completion") } : {}) }];
  }));
}

/** What LM Studio says about its models. */
function studioModels(list: any): Map<string, Partial<Served>> {
  return new Map((list.models as any[]).map((m) => [
    m.key,
    { size: m.size_bytes, sees: m.capabilities?.vision === true, chats: m.type === "llm", calm: m.capabilities?.reasoning?.allowed_options?.includes("off") === true },
  ]));
}

/** The servers running now: the one in Settings first, then the usual places. */
export async function runningServers(url: string): Promise<Server[]> {
  const bases = [...new Set([tidy(url), ...USUAL_SERVERS])];
  return (await Promise.all(bases.map(serverAt))).filter((s): s is Server => s !== null);
}

/** Ollama also lists models that run on its makers' computers: never used, since the document would leave this one. */
export const remote = (name: string) => /[-:]cloud$/i.test(name);

/** Whether a model can look at pictures, going by its name. */
export const sees = (name: string) =>
  /vl\b|[-_/]vl|vision|llava|moondream|minicpm-v|pixtral|internvl|smolvlm|qwen-?3\.5|gemma-?4/i.test(name) || (/gemma-?3(?!n)/i.test(name) && !/270m|[:-]1b/i.test(name));

/** Models that don't hold a conversation. */
const other = (name: string) => /embed|bge-|rerank|whisper|ocr|tts/i.test(name);

const named = (models: Served[], name: string) => (name ? models.find((m) => m.name === name || m.name === `${name}:latest`) : undefined);

/** The models of a server that can be used: they run here, and hold a conversation. */
export const usable = (server: Server) => server.models.filter((m) => m.chats && !remote(m.name));

/** The best of a server's models for text, or for pictures: the one named in Settings if it's there. */
export function choose(server: Server, wanted: string, pictures: boolean): string | null {
  const models = usable(server);
  const own = named(models, wanted);
  if (own && (own.sees || !pictures)) return own.name;
  if (pictures) return models.find((m) => m.sees)?.name ?? null;
  const text = models.filter((m) => !m.sees);
  return (text.find((m) => /coder/i.test(m.name)) ?? text[0] ?? models[0])?.name ?? null;
}

/** What a model says before its answer when it thinks aloud, which some servers leave in the reply. */
function withoutThoughts(text: string): string {
  const end = text.indexOf("</think>");
  if (end >= 0) return text.slice(end + "</think>".length).trimStart();
  return /^\s*<think>/.test(text) ? "" : text;
}

/** One message of a reply, or a part of one: from OpenAI's protocol, or Ollama's own. */
interface Part {
  error?: { message?: string } | string;
  choices?: Array<{ delta?: { content?: string }; message?: { content?: string }; finish_reason?: string | null }>;
  message?: { content?: string };
  done_reason?: string;
}

/**
 * The text of a streamed reply, taken in pieces that may be cut anywhere: lines of
 * `data: {…}`, or of `{…}` from Ollama.
 */
export class EventText {
  /** It ended because it was as long as it may be. */
  cut = false;
  private text = "";
  private rest = "";
  get soFar() {
    return withoutThoughts(this.text);
  }
  add(piece: string) {
    const lines = (this.rest + piece).split("\n");
    this.rest = lines.pop()!;
    lines.forEach((l) => this.take(l));
  }
  end(): string {
    this.take(this.rest);
    this.rest = "";
    return this.soFar;
  }
  private take(line: string) {
    const data = /^(?:data:\s*)?(\{.*)$/.exec(line.trim())?.[1];
    if (data) this.put(JSON.parse(data));
  }
  put(part: Part) {
    if (part.error) throw (typeof part.error === "string" ? part.error : part.error.message) ?? "The model server stopped with an error.";
    const choice = part.choices?.[0];
    this.text += choice?.delta?.content ?? choice?.message?.content ?? part.message?.content ?? "";
    if ((choice?.finish_reason ?? part.done_reason) === "length") this.cut = true;
  }
}

/** What the server said went wrong. */
function complaint(body: string): string {
  try {
    const { error } = JSON.parse(body);
    return String(error?.message ?? error ?? body).slice(0, 300);
  } catch {
    return body.slice(0, 300);
  }
}

/** Have Ollama download a model. */
export async function pull(base: string, name: string, progress: (fraction: number | null, text?: string) => void, signal?: AbortSignal) {
  let rest = "";
  let failure = "";
  const take = (line: string) => {
    if (!line.trim()) return;
    const step = JSON.parse(line) as { status?: string; total?: number; completed?: number; error?: string };
    if (step.error) failure = step.error;
    else if (step.total) progress((step.completed ?? 0) / step.total, `${gigabytes(step.completed ?? 0)} of ${gigabytes(step.total)}`);
    else progress(null, step.status);
  };
  const r = await localRequest(base.replace(/\/v1$/, "") + "/api/pull", {
    body: { model: name },
    signal,
    onPiece: (piece) => {
      const lines = (rest + piece).split("\n");
      rest = lines.pop()!;
      lines.forEach(take);
    },
  });
  forgetServers();
  if (r.status !== 200) throw `Ollama couldn't download ${name}: ${complaint(r.body)}`;
  // The last line may come only with the whole reply.
  const last = r.body.trim().split("\n").at(-1);
  if (last) take(last);
  if (failure) throw `Ollama couldn't download ${name}: ${failure}`;
}

/** A data: URL for an image. */
export async function dataUrl(image: Blob): Promise<string> {
  const bytes = new Uint8Array(await image.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${image.type || "image/png"};base64,${btoa(binary)}`;
}

/** Room for a request and its answer, in tokens. Ollama's usual 4096 is too little for a question with a few files. */
const CONTEXT = 8192;

/** Models that think before they answer whatever they're told. Their thoughts count towards the length of a reply, so they get more room. */
const thinkers = new Set<string>();
const THOUGHTS = 2000;

interface How {
  /** Answer without thinking first: "ollama" and "effort" are the ways servers are asked for it. */
  calm: "ollama" | "effort" | null;
  schema: boolean;
}

/** Ask a model at a server's address; `server` says which kind it is, where that's known. */
export async function chatAt(base: string, model: string, request: ChatRequest, server?: Server | null): Promise<string> {
  const { system, user, history = [], schema, images, temperature = 0.2, maxTokens, onText, signal } = request;
  const ollama = server?.name === "Ollama";
  const pictures = await Promise.all((images ?? []).map(dataUrl));
  // Ollama's own protocol, unlike OpenAI's, can give the model more room and keep it from thinking.
  const ask = (how: How, most: number | undefined) =>
    ollama
      ? {
          model,
          stream: true,
          options: { temperature, num_ctx: CONTEXT, ...(most ? { num_predict: most } : {}) },
          messages: [{ role: "system", content: system }, ...history, { role: "user", content: user, ...(pictures.length ? { images: pictures.map((p) => p.slice(p.indexOf(",") + 1)) } : {}) }],
          ...(how.calm ? { think: false } : {}),
          ...(how.schema ? { format: schema } : {}),
        }
      : {
          model,
          temperature,
          stream: !how.schema,
          ...(most ? { max_tokens: most } : {}),
          messages: [{ role: "system", content: system }, ...history, { role: "user", content: pictures.length ? [{ type: "text", text: user }, ...pictures.map((url) => ({ type: "image_url", image_url: { url } }))] : user }],
          ...(how.calm ? { reasoning_effort: "none" } : {}),
          ...(how.schema ? { response_format: { type: "json_schema", json_schema: { name: "reply", strict: true, schema } } } : {}),
        };
  const send = (how: How, most: number | undefined) => {
    const events = new EventText();
    let shown = "";
    return localRequest(ollama ? base.replace(/\/v1$/, "") + "/api/chat" : `${base}/chat/completions`, {
      signal,
      body: ask(how, most),
      onPiece: how.schema || !onText ? undefined : (piece) => {
        events.add(piece);
        if (events.soFar !== shown) onText((shown = events.soFar));
      },
    });
  };
  const key = `${base} ${model}`;
  const how: How = { calm: ollama ? "ollama" : server?.models.find((m) => m.name === model)?.calm ? "effort" : null, schema: schema !== undefined };
  for (;;) {
    const most = maxTokens && thinkers.has(key) ? maxTokens + THOUGHTS : maxTokens;
    const r = await send(how, most);
    if (r.status === 400 && how.calm && /think|reason/i.test(r.body)) {
      how.calm = null;
      continue;
    }
    // Servers differ in which response formats they take; the prompt asks for JSON anyway.
    if (r.status === 400 && how.schema) {
      how.schema = false;
      continue;
    }
    if (r.status !== 200) {
      if (pictures.length && /image|vision|multimodal|mmproj/i.test(r.body)) throw `${model} can't look at pictures. Choose a model that can in Settings, under AI.`;
      throw `The model server answered ${r.status}: ${complaint(r.body)}`;
    }
    const whole = new EventText();
    if (ollama || /^\s*data:/m.test(r.body)) whole.add(r.body);
    else whole.put(JSON.parse(r.body));
    const text = whole.end();
    if (text.trim() || !whole.cut || !maxTokens || thinkers.has(key)) return text;
    thinkers.add(key);
  }
}

export function serverModel(url: string, model: string): Model {
  const base = tidy(url);
  return {
    id: "server",
    name: model,
    base,
    async sees() {
      const server = await serverAt(base);
      return (server && named(server.models, model)?.sees) ?? sees(model);
    },
    async readiness() {
      if (!isLocal(base)) return { state: "unavailable", reason: "Only a server on this computer (localhost) can be used, so the document stays here." };
      if (!model) return { state: "unavailable", reason: "Enter the name of a model in Settings, under AI." };
      if (remote(model)) return { state: "unavailable", reason: `${model} doesn't run on this computer, so your document would leave it. Choose another model.` };
      const server = await serverAt(base);
      if (!server) return { state: "unavailable", reason: `Nothing answered at ${base}. Is the server running?` };
      if (named(server.models, model)) return { state: "ready" };
      if (server.name === "Ollama") return { state: "download", size: "Ollama downloads it, usually a few GB" };
      // llama.cpp and the like serve one model, whatever name is asked for.
      if (server.models.length === 1) return { state: "ready" };
      return { state: "unavailable", reason: server.models.length ? `The server doesn't have ${model}. It has ${server.models.slice(0, 5).map((m) => m.name).join(", ")}.` : "The server is running but has no models. Download one in it first." };
    },
    async prepare(progress) {
      const server = await serverAt(base);
      if (server?.name === "Ollama" && !named(server.models, model)) await pull(base, model, progress);
    },
    chat: async (request) => chatAt(base, model, request, await serverAt(base)),
  };
}
