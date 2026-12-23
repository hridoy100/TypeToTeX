// Vision models run in the app's window with Transformers.js (ONNX Runtime on WebGPU), for
// describing figures and copying tables and formulas from pictures. Downloaded once from Hugging Face, after the user agrees, and
// kept in the window's private file system (models/), from where Settings can delete them.
// (Cache Storage, Transformers.js's own choice, fails to store files of a gigabyte or more.)
//
// The Chrome extension's pages may only run scripts they ship, so ONNX Runtime's WebAssembly is
// bundled (not fetched from a CDN) and loaded from its own URL rather than a blob.
import { gpuProblem } from "./gpu";
import type { ChatRequest, Model } from "./models";

export interface VisionModelInfo {
  id: string;
  name: string;
  size: string;
  note: string;
  /** Precision of each part, chosen for size against quality. */
  dtype: Record<string, string>;
  /** Longest side, in pixels, of the image the model is shown. */
  maxSide: number;
  /** The same for copying what's printed, where small digits matter. */
  copySide: number;
  /** Both sides of the image must be a multiple of this many pixels. */
  multiple?: number;
  /** It writes down its thoughts before answering unless told not to. */
  thinks?: boolean;
  /** Its largest file, the last to arrive: when it's stored, the model is downloaded. */
  weights: string;
}

/**
 * Vision models offered for running in the browser. (SmolVLM 500M was tried as a small
 * download: it made up facts about figures, which misleads the readers this is for.)
 */
export const VISION_MODELS: readonly VisionModelInfo[] = [
  {
    // The "OPT" export runs its linear attention as one operation; the older one loops over every word.
    id: "onnx-community/Qwen3.5-4B-ONNX-OPT",
    name: "Qwen3.5 4B",
    size: "about 3.0 GB",
    note: "Recommended: the most often right about figures, and the least likely to make something up. Runs on a Mac with 16 GB of memory; not tried with less.",
    dtype: { embed_tokens: "q4f16", vision_encoder: "q4f16", decoder_model_merged: "q4f16" },
    weights: "onnx/decoder_model_merged_q4f16.onnx_data",
    maxSide: 768,
    copySide: 1120,
    multiple: 32,
    thinks: true,
  },
  {
    id: "onnx-community/Qwen2.5-VL-3B-Instruct-ONNX",
    name: "Qwen2.5-VL 3B",
    size: "about 2.6 GB",
    note: "A little smaller, but wrong about figures more often, and it often makes up what a figure doesn't show. Its licence doesn't allow commercial use. Needs about 4 GB of free GPU memory.",
    dtype: { embed_tokens: "q4f16", vision_encoder: "q4f16", decoder_model_merged: "q4f16" },
    weights: "onnx/decoder_model_merged_q4f16.onnx_data",
    maxSide: 768,
    copySide: 1120,
    // Its 14-pixel patches are merged in twos; Transformers.js rounds the size it expects to
    // this but doesn't resize the pixels to match, so the image is sized here.
    multiple: 28,
  },
];

export const DEFAULT_VISION_MODEL = VISION_MODELS[0].id;

/** Where model files are kept in the private file system. */
const MODELS_DIR = "models";
/** A model file's place on disk, from its Hugging Face URL: models/<model>/<file>. */
function placeOf(url: string): { model: string; file: string } | null {
  const m = /^https:\/\/huggingface\.co\/(.+?)\/resolve\/[^/]+\/(.+)$/.exec(url);
  return m ? { model: m[1].replace(/\//g, "__"), file: m[2].replace(/\//g, "__") } : null;
}

async function modelDir(model: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const models = await root.getDirectoryHandle(MODELS_DIR, { create });
    return await models.getDirectoryHandle(model, { create });
  } catch {
    return null;
  }
}

/** The Cache API's match and put, over files in the private file system. */
const fileCache = {
  async match(key: string | Request): Promise<Response | undefined> {
    const place = placeOf(typeof key === "string" ? key : key.url);
    const dir = place && (await modelDir(place.model, false));
    if (!place || !dir) return undefined;
    try {
      const file = await (await dir.getFileHandle(place.file)).getFile();
      return new Response(file, { headers: { "content-length": String(file.size) } });
    } catch {
      return undefined;
    }
  },
  async put(key: string | Request, response: Response): Promise<void> {
    const place = placeOf(typeof key === "string" ? key : key.url);
    const dir = place && (await modelDir(place.model, true));
    if (!place || !dir || !response.body) return;
    // Written to a temporary file that only becomes the real one when complete.
    const writable = await (await dir.getFileHandle(place.file, { create: true })).createWritable();
    try {
      await response.body.pipeTo(writable);
    } catch (e) {
      await writable.abort().catch(() => {});
      throw e;
    }
  },
};

type Transformers = typeof import("@huggingface/transformers");
let module: Promise<Transformers> | null = null;

/** Transformers.js, set up for an extension page; loaded only when a vision model is used. */
function transformers(): Promise<Transformers> {
  return (module ??= (async () => {
    const [t, { default: wasm }, { default: mjs }] = await Promise.all([
      import("@huggingface/transformers"),
      import("onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url"),
      import("onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url"),
    ]);
    t.env.allowLocalModels = false;
    t.env.useBrowserCache = false;
    t.env.useCustomCache = true;
    t.env.customCache = fileCache as never;
    // Its blob: loader would need a looser script policy than extension pages allow.
    t.env.useWasmCache = false;
    const onnx = t.env.backends.onnx as { wasm?: { wasmPaths?: unknown } };
    if (onnx.wasm) onnx.wasm.wasmPaths = { wasm: new URL(wasm, location.href).href, mjs: new URL(mjs, location.href).href };
    return t;
  })());
}

interface Loaded {
  id: string;
  processor: import("@huggingface/transformers").Processor;
  model: import("@huggingface/transformers").PreTrainedModel;
}
let loaded: { id: string; ready: Promise<Loaded> } | null = null;

async function unload() {
  const previous = loaded;
  loaded = null;
  if (previous) await previous.ready.then((l) => l.model.dispose()).catch(() => {});
}

function load(info: VisionModelInfo, progress: (fraction: number | null, text?: string) => void): Promise<Loaded> {
  if (loaded?.id !== info.id) {
    const before = unload();
    loaded = {
      id: info.id,
      ready: (async () => {
        await before;
        const t = await transformers();
        const onProgress = (p: { status: string; progress?: number; loaded?: number; total?: number }) => {
          if (p.status !== "progress_total" || !p.total) return;
          progress((p.loaded ?? 0) / p.total, `${Math.round((p.loaded ?? 0) / 1e6)} of ${Math.round(p.total / 1e6)} MB`);
        };
        const [processor, model] = await Promise.all([
          t.AutoProcessor.from_pretrained(info.id),
          t.AutoModelForImageTextToText.from_pretrained(info.id, {
            dtype: info.dtype as never,
            device: "webgpu",
            progress_callback: onProgress as never,
          }),
        ]);
        mendPositions(model as unknown as Positions);
        return { id: info.id, processor, model };
      })(),
    };
    loaded.ready.catch(() => (loaded = null));
  }
  return loaded.ready;
}

/** The model's stored files. */
async function storedFiles(id: string): Promise<File[]> {
  const dir = await modelDir(id.replace(/\//g, "__"), false);
  if (!dir) return [];
  const out: File[] = [];
  for await (const handle of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
    if (handle.kind === "file") out.push(await (handle as FileSystemFileHandle).getFile());
  }
  return out;
}

/** Whether the model is downloaded: its largest file, which arrives last, is stored. */
export async function visionModelDownloaded(id: string): Promise<boolean> {
  const info = VISION_MODELS.find((m) => m.id === id);
  const weights = info?.weights.replace(/\//g, "__");
  return (await storedFiles(id)).some((f) => f.name === weights && f.size > 0);
}

/** Bytes of the model on disk. */
export async function visionModelSize(id: string): Promise<number> {
  return (await storedFiles(id)).reduce((sum, f) => sum + f.size, 0);
}

/** Remove a downloaded vision model from disk (and from the GPU, if loaded). */
export async function deleteVisionModel(id: string) {
  if (loaded?.id === id) await unload();
  try {
    const root = await navigator.storage.getDirectory();
    const models = await root.getDirectoryHandle(MODELS_DIR);
    await models.removeEntry(id.replace(/\//g, "__"), { recursive: true });
  } catch {
    // Not there: nothing to delete.
  }
}

/**
 * An image shrunk so its longer side is at most `side` pixels, and each a multiple of
 * `multiple`. A smaller one may be enlarged up to `grow` times, so small print is readable.
 */
async function sized(image: Blob, side: number, multiple = 1, grow = 1): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  try {
    const scale = Math.min(grow, side / Math.max(bitmap.width, bitmap.height));
    const fit = (n: number) => Math.max(multiple, Math.round((n * scale) / multiple) * multiple);
    const width = fit(bitmap.width);
    const height = fit(bitmap.height);
    if (width === bitmap.width && height === bitmap.height) return image;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.convertToBlob({ type: "image/png" });
  } finally {
    bitmap.close();
  }
}

/** One request at a time: the model can't answer two at once. */
let line: Promise<unknown> = Promise.resolve();
function inLine<T>(work: () => Promise<T>): Promise<T> {
  const turn = line.then(work);
  line = turn.catch(() => {});
  return turn;
}

/** Take the model off the GPU after the answer it's on. */
export const releaseVisionModel = () => inLine(unload);

type Tensor = import("@huggingface/transformers").Tensor;
type Positions = { _get_text_only_rope_index?: (ids: Tensor, mask?: Tensor) => [Tensor, Tensor] };

/**
 * Without a picture, Transformers.js 4.3.2 puts every word after an answer's first at the wrong
 * place: it adds the prompt's length to the offset where it should take it off, so answers
 * broke off after a word. This works the offset out from the positions instead, which stays
 * right if the library is corrected.
 */
export function mendPositions(model: Positions) {
  const original = model._get_text_only_rope_index;
  if (!original) return;
  model._get_text_only_rope_index = function (ids, mask) {
    const [positions, offsets] = original.call(this, ids, mask);
    const [, batch, length] = positions.dims;
    const at = positions.data as BigInt64Array;
    const right = offsets.data as BigInt64Array;
    for (let b = 0; b < batch; b++) {
      let last = 0n;
      for (let i = b * length; i < (b + 1) * length; i++) if (at[i] > last) last = at[i];
      right[b] = last + 1n - BigInt(length);
    }
    return [positions, offsets];
  };
}

export function browserVisionModel(id: string): Model {
  const info = VISION_MODELS.find((m) => m.id === id) ?? VISION_MODELS[0];
  return {
    id: "webllm",
    name: info.name,
    async readiness() {
      const problem = await gpuProblem();
      if (problem) return { state: "unavailable", reason: problem };
      if (loaded?.id === info.id) return { state: "ready" };
      return (await visionModelDownloaded(info.id).catch(() => false)) ? { state: "ready" } : { state: "download", size: info.size };
    },
    async prepare(progress) {
      await load(info, progress);
    },
    chat: ({ system, user, history = [], images, temperature = 0.2, maxTokens = 220, exact = false, onText, signal }: ChatRequest) => inLine(async () => {
      if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
      const t = await transformers();
      const { processor, model } = await load(info, () => {});
      if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
      const pictures = await Promise.all((images ?? []).map(async (b) => (await t.RawImage.fromBlob(await sized(b, exact ? info.copySide : info.maxSide, info.multiple, exact ? 2 : 1))).rgb()));
      // A system message isn't taken reliably: it goes in front of the request.
      const first = (text: string) => (system ? `${system}\n\n${text}` : text);
      const messages = [
        ...history.map((m, i) => ({ role: m.role, content: [{ type: "text", text: i ? m.content : first(m.content) }] })),
        { role: "user", content: [...pictures.map(() => ({ type: "image" })), { type: "text", text: history.length ? user : first(user) }] },
      ];
      const prompt = processor.apply_chat_template(messages as never, { add_generation_prompt: true, ...(info.thinks ? { enable_thinking: false } : {}) } as never) as unknown as string;
      const inputs = await processor(prompt, pictures.length ? pictures : null);
      const stopper = new t.InterruptableStoppingCriteria();
      const stop = () => stopper.interrupt();
      signal?.addEventListener("abort", stop);
      let soFar = "";
      const streamer = onText && processor.tokenizer
        ? new t.TextStreamer(processor.tokenizer, { skip_prompt: true, skip_special_tokens: true, callback_function: (piece) => onText((soFar += piece)) })
        : null;
      const output = (await model.generate({
        ...inputs,
        max_new_tokens: maxTokens,
        stopping_criteria: stopper,
        ...(streamer ? { streamer } : {}),
        do_sample: temperature > 0.25,
        temperature: Math.max(temperature, 0.01),
        // Small models fall into saying the same thing again and again, but a copy has to be
        // free to: a table says "</td><td>" in every cell.
        ...(exact ? {} : { repetition_penalty: 1.15, no_repeat_ngram_size: 4 }),
      } as never).finally(() => signal?.removeEventListener("abort", stop))) as import("@huggingface/transformers").Tensor;
      if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
      const prompted = (inputs.input_ids as import("@huggingface/transformers").Tensor).dims.at(-1)!;
      const fresh = output.slice(null, [prompted, output.dims.at(-1)!]);
      return processor.batch_decode(fresh as never, { skip_special_tokens: true })[0] ?? "";
    }),
  };
}
