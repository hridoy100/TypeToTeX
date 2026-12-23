// Autocomplete's state, so the editor can say whether it's on, working or lacks a model.
import { app } from "../store.svelte";
import { pickWriter } from "./models";
import { ModelRun } from "./run.svelte";
import { forgetModel, readyModel, suggestText, type SuggestionContext } from "./suggest";

class Suggestions {
  /** The model that writes them; null when none is ready, undefined until looked up. */
  model = $state<string | null | undefined>(undefined);
  working = $state(false);
  /** Getting a model, asked for in Settings. */
  setup = new ModelRun();
  private asked = 0;

  constructor() {
    this.setup.onRetry((download) => void this.turnOn(download));
  }

  async refresh() {
    forgetModel();
    this.model = (await readyModel($state.snapshot(app.settings.ai)))?.name ?? null;
  }

  async ask(ctx: SuggestionContext, signal: AbortSignal, onText?: (soFar: string) => void): Promise<string | null> {
    const turn = ++this.asked;
    this.working = true;
    try {
      const settings = $state.snapshot(app.settings.ai);
      this.model = (await readyModel(settings))?.name ?? null;
      return await suggestText(ctx, signal, settings, onText);
    } finally {
      if (turn === this.asked) this.working = false;
    }
  }

  /** Get a model ready, downloading it when the user agreed to that. */
  async turnOn(download = false) {
    await this.setup.use(pickWriter, async () => {}, download);
    await this.refresh();
  }
}

export const suggestions = new Suggestions();
