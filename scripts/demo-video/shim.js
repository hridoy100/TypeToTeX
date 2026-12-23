// Put into the app's page before it starts: connects it to its real backend, through
// the recording script, in place of the desktop window. While a backend call runs the film's
// clock stands still, so waits are as long here as `HOLD` says and not as this computer needs.
(HOLD) => {
  if (window === window.top) return;
  Object.defineProperty(window, "devicePixelRatio", { get: () => 2.5 });
  window.open = () => null;
  window.confirm = () => true;
  const hold = (ms) => (ms ? new Promise((ok) => setTimeout(ok, ms)) : null);
  const callbacks = new Map();
  const listeners = new Map();
  let next = 1;
  window.__pending = 0;
  window.__emit = (event, payload) => {
    for (const [id, l] of listeners) if (l.event === event) callbacks.get(l.handler)?.({ event, id, payload });
  };
  const real = async (cmd, args) => {
    window.__pending++;
    try {
      const r = await window.__backend(cmd, args);
      if (r && "err" in r) throw r.err;
      return r?.ok ?? null;
    } finally {
      window.__pending--;
    }
  };
  // A model's answer, in the pieces it came in, with long waits shortened.
  async function answer({ id, url, body }) {
    const r = await real("ai_request", { id, url, body });
    if (!body) return r;
    const { think, stream } = window.__ai ?? HOLD.ai;
    const pieces = r.pieces ?? [];
    const first = pieces[0]?.[0] ?? r.took;
    await hold(Math.min(first, think));
    const length = (pieces.at(-1)?.[0] ?? 0) - first;
    const pace = length > stream ? stream / length : 1;
    let at = 0;
    for (const [when, text] of pieces) {
      const due = (when - first) * pace;
      if (due - at >= 15) { await hold(due - at); at = due; }
      window.__emit("ai-chunk", { id, text });
    }
    return { status: r.status, body: r.body };
  }
  async function invoke(cmd, args = {}) {
    if (cmd === "plugin:event|listen") { const id = next++; listeners.set(id, args); return id; }
    if (cmd === "plugin:event|unlisten") return void listeners.delete(args.eventId);
    if (cmd === "plugin:dialog|ask") return true;
    if (cmd.startsWith("plugin:")) return null;
    if (cmd === "chrome_status") return { browsers: ["Chrome"], extensionId: "" };
    if (cmd === "ai_cancel") return null;
    if (cmd === "ai_request") return answer(args);
    const r = await real(cmd, args);
    await hold(HOLD[cmd]);
    if (r && typeof r === "object" && typeof r.$bytes === "string") return Uint8Array.from(atob(r.$bytes), (c) => c.charCodeAt(0)).buffer;
    return r;
  }
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (_e, id) => listeners.delete(id) };
  window.__TAURI_INTERNALS__ = {
    invoke,
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: (fn) => { const id = next++; callbacks.set(id, fn); return id; },
    unregisterCallback: (id) => callbacks.delete(id),
  };
  // Smooth scrolling runs on the browser's own clock; do it on the film's.
  const plain = Element.prototype.scrollTo;
  Element.prototype.scrollTo = function (...a) {
    const o = a[0];
    if (typeof o !== "object" || o?.behavior !== "smooth") return plain.apply(this, a);
    const from = [this.scrollLeft, this.scrollTop];
    const to = [o.left ?? from[0], o.top ?? from[1]];
    const began = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - began) / 600), e = 1 - (1 - t) ** 3;
      plain.call(this, from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e);
      if (t < 1) requestAnimationFrame(step);
    };
    step();
  };
}
