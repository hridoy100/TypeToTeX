// Settings for the language models behind the AI features. The backend stores them as they are.

export type AiProvider = "auto" | "chrome" | "builtin" | "webllm" | "server";

export interface AiSettings {
  /** The switch for everything that uses a model. */
  enabled: boolean;
  /** auto: whichever is ready, a downloaded built-in model first. */
  provider: AiProvider;
  /** Built-in model (an id in builtinModels.json), for text and pictures; empty for the one that fits this computer. */
  builtinModel: string;
  /** Model run in the app's window with WebGPU (a WebLLM model id). */
  model: string;
  /** An OpenAI-compatible server on this computer, such as Ollama or LM Studio. */
  serverUrl: string;
  serverModel: string;
  /** Model run in the window that looks at image figures (a Transformers.js model id). */
  visionModel: string;
  /** The server's model for image figures; empty to use serverModel. */
  serverVisionModel: string;
  /** List figures without a description for screen-reader users among the problems. */
  figureNotes: boolean;
  /** Show AI suggestions as grey text while typing, with a model that's ready. */
  suggestions: boolean;
}

export const DEFAULT_AI: AiSettings = {
  enabled: true,
  provider: "auto",
  builtinModel: "",
  model: "Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC",
  serverUrl: "http://localhost:11434/v1",
  serverModel: "qwen2.5-coder:7b",
  visionModel: "onnx-community/Qwen3.5-4B-ONNX-OPT",
  serverVisionModel: "",
  figureNotes: true,
  suggestions: true,
};
