// Talking to the TypeToTeX helper from the Chrome extension. Chrome starts the
// helper (the TypeToTeX app in helper mode) and passes JSON messages both ways;
// see src-tauri/src/host.rs for the other side.

export const HOST_NAME = "app.typetotex.host";

interface ChromePort {
  postMessage(msg: unknown): void;
  onMessage: { addListener(fn: (msg: any) => void): void };
  onDisconnect: { addListener(fn: () => void): void };
}
interface ChromeRuntime {
  id?: string;
  lastError?: { message?: string };
  connectNative(name: string): ChromePort;
}

const runtime = (): ChromeRuntime | undefined => (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime;

/** True inside the TypeToTeX Chrome extension's page. */
export const inExtension = typeof window !== "undefined" && !!runtime()?.id && typeof runtime()?.connectNative === "function";

type Pending = { resolve: (v: any) => void; reject: (e: unknown) => void; parts?: string[] };

let port: ChromePort | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
const listeners = new Map<string, Set<(payload: any) => void>>();

/** Why the helper isn't reachable, or null while it is. */
export const helper = { error: null as string | null, onChange: null as (() => void) | null };

/** Turn {"$bytes": base64} back into an ArrayBuffer. */
function revive(value: any): any {
  if (value && typeof value === "object" && typeof value.$bytes === "string") {
    const bin = atob(value.$bytes);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  return value;
}

function settle(msg: any) {
  const p = pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  if ("err" in msg) p.reject(msg.err);
  else p.resolve(revive(msg.ok));
}

function connect(): ChromePort {
  if (port) return port;
  const p = runtime()!.connectNative(HOST_NAME);
  p.onMessage.addListener((msg) => {
    if (msg.event) {
      for (const fn of listeners.get(msg.event) ?? []) fn(msg.payload);
      return;
    }
    if (typeof msg.part === "number") {
      // A long reply, sent in parts: join them, then read the whole message.
      const entry = pending.get(msg.id);
      if (!entry) return;
      (entry.parts ??= [])[msg.part] = msg.data;
      if (entry.parts.filter((x) => x !== undefined).length === msg.parts) settle(JSON.parse(entry.parts.join("")));
      return;
    }
    settle(msg);
  });
  p.onDisconnect.addListener(() => {
    const why = runtime()?.lastError?.message ?? "The TypeToTeX helper stopped.";
    port = null;
    helper.error = why;
    helper.onChange?.();
    for (const [, entry] of pending) entry.reject(friendly(why));
    pending.clear();
  });
  port = p;
  helper.error = null;
  return p;
}

/** Chrome's wording for a missing helper is technical; say what to do instead. */
function friendly(why: string): string {
  return /not found|forbidden|Specified native messaging host/i.test(why)
    ? "TypeToTeX isn't connected to Chrome yet. Open the TypeToTeX app once, then reload this tab."
    : why;
}

export function nativeCall<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    try {
      connect().postMessage({ id, cmd, args });
    } catch (e) {
      pending.delete(id);
      reject(friendly(String(e)));
    }
  });
}

/** Listen for an event the helper pushes (such as "project-changed"). */
export function onNativeEvent(event: string, fn: (payload: any) => void): () => void {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event)!.add(fn);
  return () => listeners.get(event)?.delete(fn);
}

export { friendly as helperMessage };
