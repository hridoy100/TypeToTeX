// A model server on this computer: Ollama, LM Studio, or another that speaks OpenAI's
// protocol. TypeToTeX finds the first two by themselves, and can have Ollama download a model.
import { localRequest } from "../api";
import type { ChatRequest, Model } from "./models";

/** Where Ollama and LM Studio listen unless told otherwise. */
export const USUAL_SERVERS = ["http://localhost:11434/v1", "http://localhost:1234/v1"];

export interface Server {
  /** Its address, ending in /v1 as a rule. */
  base: string;
  ollama: boolean;
  /** Names of the models it has. */
  models: string[];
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
    const version = await json(base.replace(/\/v1$/, "") + "/api/version").catch(() => null);
    const models = ((list.data ?? []) as Array<{ id?: unknown }>).map((m) => m.id).filter((id): id is string => typeof id === "string");
    return { base, ollama: typeof version?.version === "string", models };
  })();
  seen.set(base, { at: Date.now(), server });
  return server;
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

const named = (models: string[], name: string) => (name ? models.find((m) => m === name || m === `${name}:latest`) : undefined);

/** The best of a server's models for text, or for pictures: the one named in Settings if it's there. */
export function choose(models: string[], wanted: string, pictures: boolean): string | null {
  const usable = models.filter((m) => !remote(m) && !other(m));
  const own = named(usable, wanted);
  if (own) return own;
  if (pictures) return usable.find(sees) ?? null;
  const text = usable.filter((m) => !sees(m));
  return text.find((m) => /coder/i.test(m)) ?? text[0] ?? usable[0] ?? null;
}

/** The text of a streamed reply, taken in pieces that may be cut anywhere: lines of `data: {…}`. */
export class EventText {
  soFar = "";
  private rest = "";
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
    const data = /^data:\s*(\{.*)$/.exec(line.trim())?.[1];
    if (!data) return;
    const part = JSON.parse(data) as { error?: { message?: string } | string; choices?: Array<{ delta?: { content?: string } }> };
    if (part.error) throw (typeof part.error === "string" ? part.error : part.error.message) ?? "The model server stopped with an error.";
    this.soFar += part.choices?.[0]?.delta?.content ?? "";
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
async function pull(base: string, name: string, progress: (fraction: number | null, text?: string) => void) {
  let rest = "";
  let failure = "";
  const take = (line: string) => {
    if (!line.trim()) return;
    const step = JSON.parse(line) as { status?: string; total?: number; completed?: number; error?: string };
    if (step.error) failure = step.error;
    else if (step.total) progress((step.completed ?? 0) / step.total, `${Math.round((step.completed ?? 0) / 1e6)} of ${Math.round(step.total / 1e6)} MB`);
    else progress(null, step.status);
  };
  const r = await localRequest(base.replace(/\/v1$/, "") + "/api/pull", {
    body: { model: name },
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

/** Ask a model at a server's address. */
export async function chatAt(base: string, model: string, { system, user, history = [], schema, images, temperature = 0.2, maxTokens, onText, signal }: ChatRequest): Promise<string> {
  const content = images?.length
    ? [{ type: "text", text: user }, ...(await Promise.all(images.map(dataUrl))).map((url) => ({ type: "image_url", image_url: { url } }))]
    : user;
  const send = async (format: object | null) => {
    const events = new EventText();
    let shown = "";
    const r = await localRequest(`${base}/chat/completions`, {
      signal,
      body: {
        model,
        temperature,
        stream: !format,
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
        messages: [{ role: "system", content: system }, ...history, { role: "user", content }],
        ...(format ? { response_format: format } : {}),
      },
      onPiece: format || !onText ? undefined : (piece) => {
        events.add(piece);
        if (events.soFar !== shown) onText((shown = events.soFar));
      },
    });
    return r;
  };
  // Servers differ in which response formats they take; the prompt asks for JSON anyway.
  let r = await send(schema ? { type: "json_schema", json_schema: { name: "reply", strict: true, schema } } : null);
  if (r.status === 400 && schema) r = await send(null);
  if (r.status !== 200) {
    if (images?.length && /image|vision|multimodal/i.test(r.body)) {
      throw `${model} can't look at images. For pictures, get a vision model in your server (such as Qwen2.5-VL or Gemma 3) and enter its name under "Vision model name" in Settings.`;
    }
    throw `The model server answered ${r.status}: ${complaint(r.body)}`;
  }
  if (/^\s*data:/m.test(r.body)) {
    const whole = new EventText();
    whole.add(r.body);
    return whole.end();
  }
  const body = JSON.parse(r.body) as { choices?: Array<{ message?: { content?: string } }> };
  return body.choices?.[0]?.message?.content ?? "";
}

export function serverModel(url: string, model: string): Model {
  const base = tidy(url);
  return {
    id: "server",
    name: model,
    async readiness() {
      if (!isLocal(base)) return { state: "unavailable", reason: "Only a server on this computer (localhost) can be used, so the document stays here." };
      if (!model) return { state: "unavailable", reason: "Enter the name of a model in Settings, under AI." };
      if (remote(model)) return { state: "unavailable", reason: `${model} doesn't run on this computer, so your document would leave it. Choose another model.` };
      const server = await serverAt(base);
      if (!server) return { state: "unavailable", reason: `Nothing answered at ${base}. Is the server running?` };
      if (named(server.models, model)) return { state: "ready" };
      if (server.ollama) return { state: "download", size: "Ollama downloads it, usually a few GB" };
      // llama.cpp and the like serve one model, whatever name is asked for.
      if (server.models.length === 1) return { state: "ready" };
      return { state: "unavailable", reason: server.models.length ? `The server doesn't have ${model}. It has ${server.models.slice(0, 5).join(", ")}.` : "The server is running but has no models. Download one in it first." };
    },
    async prepare(progress) {
      const server = await serverAt(base);
      if (server?.ollama && !named(server.models, model)) await pull(base, model, progress);
    },
    chat: (request) => chatAt(base, model, request),
  };
}
