// The models that the engine in the app runs: which there are, which suits this computer,
// their downloads, and talking to one. One model does it all: each can also look at pictures.
// It also runs model files (GGUF) that the user has already, of any size.
import { api, type EngineInfo, type OwnModel } from "../api";
import catalogue from "./builtinModels.json";
import type { Model } from "./models";
import { chatAt, gigabytes } from "./server";

export interface BuiltinModel {
  id: string;
  name: string;
  /** Memory a computer should have for it, in GB. */
  memory: number;
  note: string;
  /** The whole download, in bytes. */
  size: number;
}

export const BUILTIN_MODELS: readonly BuiltinModel[] = catalogue.map(({ id, name, memory, note, weights, vision }) => ({ id, name, memory, note, size: weights.size + vision.size }));

/** The one to suggest: the strongest that the computer has the memory for. */
const SUGGESTED = ["gemma-4-12b", "qwen3.5-9b", "qwen3.5-4b", "qwen3.5-2b"];
export function suggested(memory: number): BuiltinModel {
  const fit = SUGGESTED.map((id) => BUILTIN_MODELS.find((m) => m.id === id)!);
  return fit.find((m) => m.memory <= memory) ?? fit.at(-1)!;
}

/** What the engine can be asked to run: a built-in model, or a file of the user's own. */
export type Runnable = Pick<BuiltinModel, "id" | "name" | "size"> & { file?: OwnModel };

/** The model to use: the one chosen, else a downloaded one, the suggested first, else the suggested one. */
export function chosen(info: EngineInfo, wanted: string): Runnable {
  const file = info.own.find((m) => m.id === wanted);
  if (file) return { ...file, file };
  const own = BUILTIN_MODELS.find((m) => m.id === wanted);
  if (own) return own;
  const best = suggested(info.memory);
  const ready = (m: BuiltinModel) => info.models.some((s) => s.id === m.id && s.ready);
  return ready(best) ? best : (BUILTIN_MODELS.findLast((m) => ready(m) && m.memory <= info.memory) ?? BUILTIN_MODELS.find(ready) ?? best);
}

class Builtin {
  /** What the backend last said; null until asked. */
  info = $state.raw<EngineInfo | null>(null);
  /** Bytes that have arrived of the models being downloaded. */
  arriving = $state<Record<string, number>>({});
  private downloads = new Map<string, Promise<void>>();
  private hearing: Promise<unknown> | null = null;

  async look(): Promise<EngineInfo> {
    return (this.info = await api.engineInfo());
  }

  /** Download a model, or join the download under way. */
  download(id: string): Promise<void> {
    const before = this.downloads.get(id);
    if (before) return before;
    this.arriving[id] = this.info?.models.find((m) => m.id === id)?.stored ?? 0;
    const work = (async () => {
      await (this.hearing ??= api.onModelProgress((p) => {
        if (p.id in this.arriving) this.arriving[p.id] = p.done;
      }));
      await api.modelDownload(id);
    })().finally(async () => {
      this.downloads.delete(id);
      delete this.arriving[id];
      await this.look().catch(() => {});
    });
    this.downloads.set(id, work);
    return work;
  }
  stopDownload(id: string) {
    return api.modelStopDownload(id);
  }
  /** Offer a model file of the user's own. */
  async add(path: string): Promise<OwnModel> {
    const model = await api.modelAdd(path);
    await this.look();
    return model;
  }
  /** Delete a downloaded model, or take the user's own file off the list, which leaves the file. */
  async delete(id: string) {
    await api.modelDelete(id);
    await this.look();
  }
  /** Free the memory a running model takes. */
  release() {
    return api.engineStop().catch(() => {});
  }
}
export const builtin = new Builtin();

const NONE = "This copy of TypeToTeX has no built-in models for this computer.";

/** The built-in model that Settings asks for, looked up anew each time it's needed. */
export function builtinModel(wanted: string): Model {
  let model: Runnable | null = null;
  const pick = async () => {
    const info = await builtin.look();
    model = chosen(info, wanted);
    return { info, model, stored: info.models.find((m) => m.id === model!.id) };
  };
  return {
    id: "builtin",
    get name() {
      return (model ?? chosen(builtin.info ?? { available: false, memory: 0, models: [], own: [] }, wanted)).name;
    },
    async readiness() {
      const { info, model, stored } = await pick();
      if (!info.available) return { state: "unavailable", reason: NONE };
      if (model.file) return model.file.there ? { state: "ready" } : { state: "unavailable", reason: `${model.file.path} isn't there any more. Add it again in Settings, or choose another model.` };
      return stored?.ready ? { state: "ready" } : { state: "download", size: gigabytes(model.size) };
    },
    async sees() {
      const { model } = await pick();
      return !model.file || model.file.sees;
    },
    async prepare(progress) {
      const { model, stored } = await pick();
      if (!stored?.ready && !model.file) {
        const tell = setInterval(() => {
          const done = builtin.arriving[model.id];
          if (done !== undefined) progress(done / model.size, `${gigabytes(done)} of ${gigabytes(model.size)}. You can go on writing; Settings shows it too.`);
        }, 300);
        await builtin.download(model.id).finally(() => clearInterval(tell));
      }
      progress(null);
      await api.engineStart(model.id);
    },
    async chat(request) {
      model ??= (await pick()).model;
      // At once when it's running already.
      const base = await api.engineStart(model.id);
      if (request.signal?.aborted) throw new DOMException("Stopped", "AbortError");
      return chatAt(base, model.id, { ...request, maxTokens: request.maxTokens ?? 2048 });
    },
  };
}
