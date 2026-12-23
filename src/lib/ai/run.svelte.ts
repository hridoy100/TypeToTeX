// Getting a model ready for a dialog: what the user has to agree to first, loading, and
// what went wrong. ModelGate.svelte shows it.
import { app } from "../store.svelte";
import type { Model } from "./models";
import type { AiSettings } from "./settings";

export type RunPhase = "idle" | "needs-download" | "unavailable" | "preparing" | "working" | "failed";

export class ModelRun {
  phase = $state<RunPhase>("idle");
  name = $state("");
  /** 0..1 while a model downloads or loads, when known. */
  progress = $state<number | null>(null);
  progressText = $state("");
  /** The size of the download, or what went wrong. */
  message = $state("");
  private control: AbortController | null = null;
  private again: ((download: boolean) => void) | null = null;

  get busy() {
    return this.phase === "preparing" || this.phase === "working";
  }

  /**
   * Run `work` with the model `pick` chooses, once it's ready. Undefined when it isn't,
   * or when stopped or failed; `phase` says which.
   */
  async use<T>(pick: (s: AiSettings) => Promise<Model | null>, work: (model: Model, signal: AbortSignal) => Promise<T>, download = false): Promise<T | undefined> {
    this.stop();
    const control = (this.control = new AbortController());
    const { signal } = control;
    const set = (phase: RunPhase, message = "") => {
      if (!signal.aborted) [this.phase, this.message] = [phase, message];
    };
    this.progress = null;
    this.progressText = "";
    set("preparing");
    try {
      const model = await pick($state.snapshot(app.settings.ai));
      if (signal.aborted) return;
      if (!model) return void set("unavailable", "The AI assistant is turned off in Settings.");
      this.name = model.name;
      const r = await model.readiness();
      if (signal.aborted) return;
      if (r.state === "unavailable") return void set("unavailable", r.reason);
      if (r.state === "download" && !download) return void set("needs-download", r.size);
      await model.prepare((progress, text) => {
        if (!signal.aborted) [this.progress, this.progressText] = [progress, text ?? ""];
      });
      if (signal.aborted) return;
      set("working");
      const result = await work(model, signal);
      if (signal.aborted) return;
      set("idle");
      return result;
    } catch (e) {
      if (signal.aborted) return;
      const why = e instanceof Error ? e.message : String(e);
      set("failed", /out of memory|device lost|GPUDevice/i.test(why) ? "The GPU ran out of memory for this model. Close other programs that use it, or choose a smaller model in Settings." : why);
    } finally {
      if (this.control === control) this.control = null;
    }
  }

  stop() {
    this.control?.abort();
    this.control = null;
    this.phase = "idle";
    this.message = "";
  }

  fail(message: string) {
    this.phase = "failed";
    this.message = message;
  }

  /** What to do when the user agrees or tries again. */
  onRetry(run: (download: boolean) => void) {
    this.again = run;
  }
  retry(download = false) {
    this.again?.(download);
  }
}
