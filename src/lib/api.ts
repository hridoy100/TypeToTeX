// Thin typed layer over the Rust commands. When the UI runs in a plain browser
// (npm run dev without Tauri) a small in-memory demo project stands in, so the
// interface can be developed and screenshotted without the desktop shell.
import { invoke } from "@tauri-apps/api/core";
import { demoBackend } from "./demo";

export interface Entry {
  name: string;
  path: string;
  isDir: boolean;
  children?: Entry[];
}

export interface ProjectConfig {
  mainFile: string | null;
  engine: Engine | null;
}

export interface OpenedProject {
  root: string;
  name: string;
  tree: Entry[];
  config: ProjectConfig;
}

export interface ToolchainStatus {
  distribution: string | null;
  tools: Array<{ name: string; purpose: string; required: boolean; path: string | null }>;
  ready: boolean;
  os: "windows" | "macos" | "linux" | "";
}

export interface TemplateInfo {
  id: string;
  name: string;
  description: string;
}

export interface Settings {
  recentProjects: string[];
  theme: "system" | "light" | "dark";
  editorFontSize: number;
  wordWrap: boolean;
  compileOnSave: boolean;
  quickCompile: boolean;
  /** Editor colour theme id; "typetotex" follows the app's light or dark look. */
  editorTheme: string;
}

export type Engine = "pdflatex" | "xelatex" | "lualatex";

export interface Diagnostic {
  severity: "error" | "warning" | "info";
  file: string | null;
  line: number | null;
  message: string;
}

export interface BuildOutcome {
  ok: boolean;
  engine: Engine;
  pdf: string | null;
  diagnostics: Diagnostic[];
  log: string;
  durationMs: number;
  cancelled: boolean;
  quick: boolean;
}

export interface PdfSpot { page: number; x: number; y: number; width: number; height: number }
export interface SourceSpot { file: string; line: number }
export interface ProjectIndex {
  labels: Array<{ key: string; file: string; line: number }>;
  citations: Array<{ key: string; title: string | null }>;
  macros: Array<{ name: string; args: number; file: string }>;
  environments: string[];
}

export const inDesktopApp = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return inDesktopApp ? invoke<T>(cmd, args) : demoBackend<T>(cmd, args ?? {});
}

export const api = {
  openProject: (path: string) => call<OpenedProject>("open_project", { path }),
  projectTree: () => call<Entry[]>("project_tree"),
  readFile: (path: string) => call<string>("read_file", { path }),
  writeFile: (path: string, contents: string) => call<void>("write_file", { path, contents }),
  createEntry: (path: string, isDir: boolean) => call<void>("create_entry", { path, isDir }),
  renameEntry: (from: string, to: string) => call<void>("rename_entry", { from, to }),
  deleteEntry: (path: string) => call<void>("delete_entry", { path }),
  readBinary: async (path: string) => new Uint8Array(await call<ArrayBuffer>("read_binary", { path })),
  compile: (mainFile: string, engine: Engine | null = null, quick = false) => call<BuildOutcome>("compile", { mainFile, engine, quick }),
  importFiles: (sources: string[], destDir: string) => call<string[]>("import_files", { sources, destDir }),
  cancelCompile: () => call<void>("cancel_compile"),
  syncToPdf: (mainFile: string, file: string, line: number) => call<PdfSpot | null>("sync_to_pdf", { mainFile, file, line }),
  syncToSource: (mainFile: string, page: number, x: number, y: number) => call<SourceSpot | null>("sync_to_source", { mainFile, page, x, y }),
  projectIndex: () => call<ProjectIndex>("project_index"),
  saveProjectConfig: (config: ProjectConfig) => call<void>("save_project_config", { config }),
  toolchainStatus: () => call<ToolchainStatus>("toolchain_status"),
  listTemplates: () => call<TemplateInfo[]>("list_templates"),
  createProject: (parent: string, name: string, template: string) => call<string>("create_project", { parent, name, template }),
  getSettings: () => call<Settings>("get_settings"),
  saveSettings: (settings: Settings) => call<void>("save_settings", { settings }),
};

/** Ask the user for a folder. Returns null if they cancel. */
export async function pickFolder(title = "Open a LaTeX project folder"): Promise<string | null> {
  if (!inDesktopApp) return "/demo/thesis";
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ directory: true, title });
  return typeof picked === "string" ? picked : null;
}

/** Open a web page in the user's browser. */
export async function openExternal(url: string) {
  if (!inDesktopApp) return void window.open(url, "_blank", "noopener");
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url);
}

export async function confirmAction(message: string): Promise<boolean> {
  if (!inDesktopApp) return window.confirm(message);
  const { ask } = await import("@tauri-apps/plugin-dialog");
  return ask(message, { title: "TypeToTeX", kind: "warning" });
}
