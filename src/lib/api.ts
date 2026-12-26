// Thin typed layer over the Rust commands. When the UI runs in a plain browser
// (npm run dev without Tauri) a small in-memory demo project stands in, so the
// interface can be developed and screenshotted without the desktop shell.
import { invoke } from "@tauri-apps/api/core";
import { demoBackend } from "./demo";
import { inExtension, nativeCall, onNativeEvent } from "./native";
import type { AiSettings } from "./ai/settings";
import type { LiveState, Outside, SharedFile } from "./together/session";
import { ENDLESS, problemsIn, type Sources } from "./tex/problems";

export { inExtension };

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
  theme: "system" | "light" | "white" | "dark";
  editorFontSize: number;
  wordWrap: boolean;
  compileOnSave: boolean;
  /** Typeset unsaved text while typing. */
  livePreview: boolean;
  /** What the Compile button runs: full, fast, draft or part (current file only). */
  compileMode: "full" | "fast" | "draft" | "part";
  /** Editor colour theme id; "typetotex" follows the app's light or dark look. */
  editorTheme: string;
  /** How the editor and PDF are arranged. */
  layout: "side" | "stacked" | "editor" | "pdf";
  /** Share of the work area given to the editor when split (0.15 to 0.85). */
  split: number;
  /** In the dark theme: dark PDF pages (true) or white ones (false). */
  pdfDark: boolean;
  /** PDF first: on the left, or on top when stacked. */
  swapPanes: boolean;
  /** A soft click for each key typed in the editor. */
  soundTyping: boolean;
  /** Which keyboard typing sounds like: an id from KEYBOARDS in keyboards.ts. */
  soundKeyboard: string;
  /** A chime when a compile works. */
  soundSuccess: boolean;
  /** A gentle low tone when a compile has errors. */
  soundError: boolean;
  /** A sparkle, and a note, for every 100 words written in a session. */
  soundMilestones: boolean;
  /** 0 to 1. */
  soundVolume: number;
  /** The voice that reads aloud, or "" for the one that fits. */
  readVoice: string;
  /** 1 is the voice's normal speed. */
  readSpeed: number;
  /** Read the AI's answers aloud as they come. */
  readAnswers: boolean;
  /** Edit shared projects live with co-authors who have them open. */
  liveEditing: boolean;
  /** List words while writing, and show how a common phrase goes on. */
  wordHints: boolean;
  /** The language models behind the AI features. */
  ai: AiSettings;
}

export interface SystemVoice { name: string; language: string }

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
  /** "live": the live preview, not a compile. */
  mode: "full" | "fast" | "draft" | "part" | "live";
  /** For a "part" build, the file that was typeset. */
  part?: string | null;
}

export interface LiveRequest {
  mainFile: string;
  engine: Engine | null;
  /** The text of every open file. */
  texts: Record<string, string>;
  active: string | null;
  line: number;
  column: number;
  /** The user has paused: typeset everything as it stands and report the mistakes. */
  settle: boolean;
}
/** A newer version of a chapter: its `pages` take the place of `count` pages from `at` (0-based). */
export interface LiveSlice { pdf: string; at: number; count: number; pages: number; from: number; to: number; files: string[] }
export interface LiveOutcome {
  /** Whether there is something new to show. */
  shown: boolean;
  /** Part of the text doesn't work yet, and was closed or left as it was. */
  held: boolean;
  /** Given up for a newer request. */
  stopped: boolean;
  pdf: string | null;
  slices: LiveSlice[];
  /** Another run would come out different: references or contents changed. */
  unsettled: boolean;
  log: string;
  dir: string;
  engine: Engine;
  durationMs: number;
}

export interface PdfSpot { page: number; x: number; y: number; width: number; height: number }
export interface SourceSpot { file: string; line: number }
export interface ProjectIndex {
  labels: Array<{ key: string; file: string; line: number }>;
  citations: Array<{ key: string; title: string | null }>;
  macros: Array<{ name: string; args: number; file: string }>;
  environments: string[];
}

export interface GitHubLink {
  owner: string;
  repo: string;
  branch: string;
  commit?: string | null;
  syncedAt?: number | null;
  /** Sync in the background while the project is open. */
  auto: boolean;
  /** What the signed-in user may do in this project. */
  role: Role;
}
/** edit: everything. comment: read and comment. view: read only. */
export type Role = "edit" | "comment" | "view";
export interface GitHubStatus {
  login: string | null;
  /** True when this build can sign in through the browser (OAuth device flow). */
  deviceFlow: boolean;
  link: GitHubLink | null;
}
export interface DeviceCode { deviceCode: string; userCode: string; verificationUri: string; interval: number; expiresIn: number }
export interface RepoInfo { owner: string; name: string; fullName: string; private: boolean; defaultBranch: string; htmlUrl: string; canPush: boolean }
export interface SyncReport {
  uploaded: string[];
  downloaded: string[];
  deletedRemote: string[];
  deletedLocal: string[];
  /** Changed on both sides in different places, and combined. */
  merged: string[];
  /** Changed on both sides in the same place; waiting for the user to choose. */
  conflicts: string[];
  /** Without edit access: where the user's own versions were moved to. */
  setAside: string[];
  /** Versions of files that were edited live, for live editing to take in. */
  unsettled: Outside[];
  commit: string | null;
}

/** A stretch of a merged file: settled, or changed differently on both sides. */
export type Chunk = { kind: "same"; text: string } | { kind: "conflict"; mine: string; theirs: string };
export interface ConflictDetail {
  path: string;
  /** null when the file isn't text. */
  chunks: Chunk[] | null;
  mineId: string;
  theirsId: string;
}
export type Choice = { keep: "text"; text: string } | { keep: "mine" | "theirs" | "both" };

export interface Person { login: string; role: Role; admin: boolean; invitation: number | null }
export interface Team { people: Person[]; canManage: boolean; org: boolean; private: boolean }
export interface Invitation { id: number; fullName: string; inviter: string }
/** Where someone's app can be reached for live editing. */
/** A version of the project: a commit on GitHub. */
export interface Version { sha: string; parent: string | null; title: string; people: string[]; at: string }
/** A file that differs between two versions, as the id of its contents in each. */
export interface Difference { path: string; before: string | null; after: string | null }
export interface Address { id: string; relay: string | null; direct?: string[] }
export interface Peer { login: string; file: string | null; at: string; role?: Role; live?: Address | null }
export type TogetherEvent = { kind: "up" | "down" | "unknown"; id: string } | { kind: "message"; id: string; data: string }

/** The text a comment is about, and a little around it to find it again. */
export interface Anchor { path: string; line: number; quote: string; before: string; after: string }
export interface Thread {
  number: number;
  anchor: Anchor;
  author: string;
  body: string;
  at: string;
  resolved: boolean;
  url: string;
  /** By comment id, in the order they were written. */
  replies: Record<string, { author: string; body: string; at: string }>;
}

export const inDesktopApp = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** True when a real backend is there: the desktop app, or the Chrome extension's helper. */
export const hasBackend = inDesktopApp || inExtension;

function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (inDesktopApp) return invoke<T>(cmd, args);
  if (inExtension) return nativeCall<T>(cmd, args ?? {});
  return demoBackend<T>(cmd, args ?? {});
}

/** Sharing, presence, conflicts and comments (src-tauri/src/collab.rs). */
const collab = <T>(cmd: string, args: Record<string, unknown> = {}) => call<T>("collab", { cmd, args });

/** Files changed on disk outside TypeToTeX. Returns a function that stops listening. */
export const onProjectChanged = (fn: (paths: string[]) => void) => listenFor("project-changed", fn);
/** Co-authors' apps connecting, leaving and saying something. */
export const onTogether = (fn: (e: TogetherEvent) => void) => listenFor("together", fn);

function listenFor<T>(event: string, fn: (payload: T) => void): () => void {
  if (inExtension) return onNativeEvent(event, fn);
  if (!inDesktopApp) return () => {};
  let stop: (() => void) | undefined;
  let stopped = false;
  import("@tauri-apps/api/event").then(({ listen }) =>
    listen<T>(event, (e) => fn(e.payload)).then((u) => (stopped ? u() : (stop = u))),
  );
  return () => { stopped = true; stop?.(); };
}

// ---- Trial runs -------------------------------------------------------

interface Trial { log: string; pdf: string | null; dir: string; endless: boolean }

/** How long the last whole build took, in ms, to know when a trial has gone on too long. */
let took: number | null = null;

/** One at a time, reading the PDF included: the next one replaces it. */
let trials: Promise<unknown> = Promise.resolve();
function trial<T>(mainFile: string, engine: Engine | null, overrides: Record<string, string>, document: string | null, use: (t: Trial) => Promise<T>): Promise<T> {
  const limitMs = took === null ? 60_000 : Math.max(20_000, took * 4);
  const run = trials.then(async () => use(await call<Trial>("trial", { mainFile, engine, overrides, document, limitMs })));
  trials = run.catch(() => {});
  return run;
}

const readBinary = async (path: string) => new Uint8Array(await call<ArrayBuffer>("read_binary", { path }));

/** Compile, and list its problems where the mistakes are (see tex/problems.ts). */
async function compile(mainFile: string, engine: Engine | null, mode: string, file: string | null): Promise<BuildOutcome> {
  const outcome = await call<BuildOutcome>("compile", { mainFile, engine, mode, file });
  if (outcome.cancelled || !hasBackend) return outcome;
  took = outcome.durationMs;
  const sources = await call<Sources>("tex_sources").catch(() => null);
  return sources ? { ...outcome, diagnostics: problemsIn(outcome.log, projectRoot, sources, mainFile) } : outcome;
}
let projectRoot = "";

async function toBase64(contents: Blob): Promise<string> {
  const bytes = new Uint8Array(await contents.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export interface EngineInfo {
  /** Whether this app came with a model engine that this computer can run. */
  available: boolean;
  /** The computer's memory, in GB. */
  memory: number;
  models: Array<{ id: string; ready: boolean; stored: number; downloading: boolean }>;
  /** Model files of the user's own. */
  own: OwnModel[];
}

export interface OwnModel {
  id: string;
  name: string;
  path: string;
  /** In bytes, all its parts together. */
  size: number;
  /** Whether what lets it look at pictures was found beside it. */
  sees: boolean;
  /** Whether the file is still there. */
  there: boolean;
}

// ---- Model servers on this computer -----------------------------------

/** One event from the backend, in the app's window and in the extension. */
const listenTo = <T>(event: string, take: (payload: T) => void): Promise<unknown> =>
  inExtension ? Promise.resolve(onNativeEvent(event, take)) : import("@tauri-apps/api/event").then(({ listen }) => listen<T>(event, (e) => take(e.payload)));

let requests = 0;
/** Who gets the pieces of each reply. One listener, there before the first request, misses none. */
const pieces = new Map<string, (text: string) => void>();
let hearing: Promise<unknown> | null = null;
function hear(): Promise<unknown> {
  return (hearing ??= listenTo<{ id: string; text: string }>("ai-chunk", (p) => pieces.get(p.id)?.(p.text)));
}

/**
 * GET, or POST when there's a `body`, from a server on this computer. `onPiece` gets the
 * reply as it arrives; the last pieces may come only with the whole reply.
 */
export async function localRequest(url: string, { body, onPiece, signal }: { body?: object; onPiece?: (text: string) => void; signal?: AbortSignal } = {}): Promise<{ status: number; body: string }> {
  const stopped = () => new DOMException("Stopped", "AbortError");
  if (signal?.aborted) throw stopped();
  if (!hasBackend) {
    const r = await fetch(url, { signal, ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    let all = "";
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      all += part.value;
      onPiece?.(part.value);
    }
    return { status: r.status, body: all };
  }
  const id = `${Date.now()}-${++requests}`;
  let failure: unknown;
  if (onPiece) {
    await hear();
    if (signal?.aborted) throw stopped();
    pieces.set(id, (text) => {
      if (signal?.aborted) return;
      try {
        onPiece(text);
      } catch (e) {
        failure ??= e;
      }
    });
  }
  let stop = () => {};
  try {
    const reply = await Promise.race([
      call<{ status: number; body: string }>("ai_request", { id, url, body: body ? JSON.stringify(body) : null }),
      new Promise<never>((_, reject) => {
        stop = () => {
          void call("ai_cancel", { id });
          reject(stopped());
        };
        signal?.addEventListener("abort", stop);
      }),
    ]);
    if (failure) throw failure;
    return reply;
  } finally {
    signal?.removeEventListener("abort", stop);
    pieces.delete(id);
  }
}

export const api = {
  /** The built-in model engine and its models. */
  engineInfo: () => (hasBackend ? call<EngineInfo>("engine_info") : Promise.resolve({ available: false, memory: 0, models: [], own: [] } as EngineInfo)),
  /** Run a downloaded model; returns the engine's address once it answers. */
  engineStart: (id: string) => call<string>("engine_start", { id }),
  /** The voices of Linux's speech service, which a window there can't use by itself. */
  voiceList: () => (hasBackend ? call<SystemVoice[]>("voice_list") : Promise.resolve([] as SystemVoice[])),
  /** Says it, and answers when it has: false if it was stopped, or a screen reader spoke instead. */
  voiceSpeak: (text: string, voice: string, language: string, speed: number) => call<boolean>("voice_speak", { text, voice, language, speed }),
  voiceStop: () => (hasBackend ? call<void>("voice_stop") : Promise.resolve()),
  /** Heart, the voice that can be downloaded; its download goes through modelDownload. */
  heartStatus: () => (hasBackend ? call<EngineInfo["models"][number]>("heart_status") : Promise.resolve(null)),
  heartFile: (name: string) => call<ArrayBuffer>("heart_file", { name }),
  /** 24,000 samples a second, 16 bits each. */
  heartSpeak: (tokens: number[], speed: number) => call<ArrayBuffer>("heart_speak", { tokens, speed }),
  engineStop: () => (hasBackend ? call<void>("engine_stop") : Promise.resolve()),
  modelDownload: (id: string) => call<void>("model_download", { id }),
  modelStopDownload: (id: string) => call<void>("model_stop_download", { id }),
  modelDelete: (id: string) => call<void>("model_delete", { id }),
  /** Offer a model file (GGUF) of the user's own; it stays where it is. */
  modelAdd: (path: string) => call<OwnModel>("model_add", { path }),
  onModelProgress: (take: (p: { id: string; done: number; total: number }) => void) => (hasBackend ? listenTo("model-progress", take) : Promise.resolve()),
  openProject: async (path: string) => {
    const opened = await call<OpenedProject>("open_project", { path });
    projectRoot = opened.root;
    took = null;
    return opened;
  },
  projectTree: () => call<Entry[]>("project_tree"),
  readFile: (path: string) => call<string>("read_file", { path }),
  writeFile: (path: string, contents: string) => call<void>("write_file", { path, contents }),
  /** Save an edit that started from `expected`. False: the file has changed on disk since, and nothing was written. */
  saveFile: (path: string, contents: string, expected: string) => call<boolean>("save_file", { path, contents, expected }),
  mergeText: (base: string, mine: string, theirs: string) => call<Chunk[]>("merge_text", { base, mine, theirs }),
  createEntry: (path: string, isDir: boolean) => call<void>("create_entry", { path, isDir }),
  renameEntry: (from: string, to: string) => call<void>("rename_entry", { from, to }),
  deleteEntry: (path: string) => call<void>("delete_entry", { path }),
  readBinary,
  /** Save a new file, such as a pasted picture. Never replaces one that's there. */
  writeBinary: async (path: string, contents: Blob) => call<void>("write_binary", { path, contents: await toBase64(contents) }),
  compile: (mainFile: string, engine: Engine | null = null, mode = "full", file: string | null = null) => compile(mainFile, engine, mode, file),
  livePreview: (request: LiveRequest) => call<LiveOutcome>("live_preview", { request }),
  liveStop: () => call<void>("live_stop"),
  /** The problems in a live preview's log, placed in the text it was made from. */
  liveProblems: async (o: LiveOutcome, mainFile: string, open: Record<string, string>): Promise<Diagnostic[]> => {
    const { files, texts } = await call<Sources>("tex_sources");
    const changed = Object.fromEntries(Object.entries(open).filter(([path]) => path.endsWith(".tex")));
    return problemsIn(o.log, o.dir, { files, texts: { ...texts, ...changed } }, mainFile);
  },
  /** Typeset once with files replaced; the project is left as it is. Returns TeX's problems. */
  checkFix: (mainFile: string, engine: Engine | null, overrides: Record<string, string>): Promise<Diagnostic[]> =>
    trial(mainFile, engine, overrides, null, async (t) => {
      if (t.endless) return [{ severity: "error", file: null, line: null, message: ENDLESS }];
      const { files, texts } = await call<Sources>("tex_sources");
      const changed = Object.fromEntries(Object.entries(overrides).filter(([path]) => path.endsWith(".tex")));
      return problemsIn(t.log, t.dir, { files: [...new Set([...files, ...Object.keys(overrides)])], texts: { ...texts, ...changed } }, mainFile);
    }),
  /** Typeset a made-up document with the project's files at hand; the project is left as it is. */
  typeset: (mainFile: string, engine: Engine | null, document: string): Promise<{ pdf: Uint8Array | null; log: string }> =>
    trial(mainFile, engine, {}, document, async (t) => {
      if (t.endless) throw ENDLESS;
      return { pdf: t.pdf ? await readBinary(t.pdf) : null, log: t.log };
    }),
  cleanBuild: () => call<void>("clean_build"),
  importFiles: (sources: string[], destDir: string) => call<string[]>("import_files", { sources, destDir }),
  cancelCompile: () => call<void>("cancel_compile"),
  syncToPdf: (mainFile: string, file: string, line: number, pdf: string | null = null) => call<PdfSpot | null>("sync_to_pdf", { mainFile, file, line, pdf }),
  syncToSource: (mainFile: string, page: number, x: number, y: number, pdf: string | null = null) => call<SourceSpot | null>("sync_to_source", { mainFile, page, x, y, pdf }),
  projectIndex: () => call<ProjectIndex>("project_index"),
  saveProjectConfig: (config: ProjectConfig) => call<void>("save_project_config", { config }),
  toolchainStatus: () => call<ToolchainStatus>("toolchain_status"),
  listTemplates: () => call<TemplateInfo[]>("list_templates"),
  createProject: (parent: string, name: string, template: string) => call<string>("create_project", { parent, name, template }),
  getSettings: () => call<Settings>("get_settings"),
  saveSettings: (settings: Settings) => call<void>("save_settings", { settings }),
  githubStatus: () => call<GitHubStatus>("github_status"),
  githubStartLogin: () => call<DeviceCode>("github_start_login"),
  githubFinishLogin: (c: DeviceCode) => call<string>("github_finish_login", { deviceCode: c.deviceCode, interval: c.interval, expiresIn: c.expiresIn }),
  githubUseToken: (token: string) => call<string>("github_use_token", { token }),
  githubSignOut: () => call<void>("github_sign_out"),
  githubRepos: () => call<RepoInfo[]>("github_repos"),
  githubCreateRepo: (name: string, isPrivate: boolean) => call<RepoInfo>("github_create_repo", { name, private: isPrivate }),
  githubLink: (owner: string, repo: string, branch: string) => call<GitHubLink>("github_link", { owner, repo, branch }),
  githubUnlink: () => call<void>("github_unlink"),
  githubSync: (together: { files: Record<string, SharedFile>; authors: string[] } | null = null) => call<SyncReport>("github_sync", { together }),
  togetherStart: () => call<Address>("together_start"),
  togetherMeet: (people: Address[]) => call<void>("together_meet", { people }),
  togetherSend: (to: string | null, data: string) => call<void>("together_send", { to, data }),
  togetherStop: () => call<void>("together_stop"),
  bases: () => collab<Record<string, string>>("bases"),
  baseText: (path: string) => collab<string>("base_text", { path }),
  liveStates: () => collab<Record<string, LiveState[]>>("live_states"),
  history: (page: number) => collab<Version[]>("history", { page }),
  versionChanges: (sha: string, parent: string | null) => collab<Difference[]>("version_changes", { sha, parent }),
  sinceVersion: (sha: string) => collab<Difference[]>("since_version", { sha }),
  /** A file in some version, or null if it isn't text. */
  blobText: (id: string) => collab<string | null>("blob_text", { id }),
  restoreFile: (path: string, id: string) => collab<void>("restore_file", { path, id }),
  setAutoSync: (auto: boolean) => collab<void>("set_auto", { auto }),
  conflict: (path: string) => collab<ConflictDetail>("conflict", { path }),
  resolveConflict: (d: ConflictDetail, choice: Choice) => collab<string[]>("resolve_conflict", { path: d.path, mineId: d.mineId, theirsId: d.theirsId, choice }),
  team: () => collab<Team>("team"),
  invite: (login: string, role: Role) => collab<void>("invite", { login, role }),
  setRole: (login: string, role: Role) => collab<void>("set_role", { login, role }),
  removePerson: (login: string, invitation: number | null) => collab<void>("remove_person", { login, invitation }),
  invitations: () => collab<Invitation[]>("invitations"),
  acceptInvitation: (id: number) => collab<void>("accept_invitation", { id }),
  join: (parent: string, owner: string, repo: string, branch: string) => collab<string>("join", { parent, owner, repo, branch }),
  announce: (file: string | null, live: Address | null) => collab<void>("announce", { file, live }),
  leave: () => collab<void>("leave"),
  peers: () => collab<{ peers: Peer[]; now: string | null }>("peers"),
  comments: (full: boolean) => collab<Thread[]>("comments", { full }),
  savedComments: () => collab<Thread[]>("saved_comments"),
  comment: (anchor: Anchor, body: string) => collab<Thread[]>("comment", { anchor, body }),
  reply: (number: number, body: string) => collab<Thread[]>("reply", { number, body }),
  setResolved: (number: number, resolved: boolean) => collab<Thread[]>("set_resolved", { number, resolved }),
  chromeStatus: () => call<{ browsers: string[]; extensionId: string }>("chrome_status"),
};

/** Ask the user for a folder. Returns null if they cancel. */
export async function pickFolder(title = "Open a LaTeX project folder"): Promise<string | null> {
  if (inExtension) return nativeCall<string | null>("pick_folder", { title });
  if (!inDesktopApp) return "/demo/thesis";
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ directory: true, title });
  return typeof picked === "string" ? picked : null;
}

/** Ask the user for files, or folders when `folders` is true, to copy into the project. */
export async function pickUploads(folders: boolean): Promise<string[]> {
  if (inExtension) return nativeCall<string[]>("pick_files", { folders, title: folders ? "Upload folders" : "Upload files" });
  if (!inDesktopApp) return [];
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ multiple: true, directory: folders, title: folders ? "Upload folders" : "Upload files" });
  return picked === null ? [] : Array.isArray(picked) ? picked : [picked];
}

/** Ask the user for a model file (GGUF). Returns null if they cancel. */
export async function pickModelFile(): Promise<string | null> {
  const title = "Choose a model file";
  if (inExtension) return (await nativeCall<string[]>("pick_files", { extension: "gguf", title }))[0] ?? null;
  if (!inDesktopApp) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ title, filters: [{ name: "Models (GGUF)", extensions: ["gguf"] }] });
  return typeof picked === "string" ? picked : null;
}

/** Show a folder or file in Finder, Explorer or the file manager. */
export async function revealInFolder(path: string) {
  if (inExtension) return void (await nativeCall("reveal", { path }));
  if (!inDesktopApp) return;
  const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
  await revealItemInDir(path);
}

/** What the system file manager is called here, for menu labels. */
export const fileManagerName = /Mac/i.test(navigator.userAgent) ? "Finder" : /Win/i.test(navigator.userAgent) ? "Explorer" : "file manager";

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
