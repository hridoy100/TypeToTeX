<script lang="ts">
  // PDF preview built on pdf.js. Pages are laid out at once (so scrolling is
  // stable) but only drawn when they come near the viewport.
  import { onMount, untrack } from "svelte";
  import { clickToPdf, pdfToScreen, scrollFor, scrollKeeping, wheelZoomFactor } from "../pdf/geometry";
  import * as pdfjs from "pdfjs-dist";
  import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
  import type { PDFDocumentLoadingTask, PDFPageProxy, RenderTask } from "pdfjs-dist";
  import Icon from "./Icon.svelte";
  import { arrange } from "../pdf/pages";
  import { live } from "../live.svelte";
  import { app, type ShownSlice } from "../store.svelte";

  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  type Fit = "width" | "page" | number;

  let scroller: HTMLDivElement;
  let pagesEl: HTMLDivElement;
  /** The open PDFs: the document, and chapters of it from the live preview. */
  let opened = new Map<Uint8Array, { task: PDFDocumentLoadingTask; pages: PDFPageProxy[] }>();
  let pages: PDFPageProxy[] = [];
  let pageCount = $state(0);
  let currentPage = $state(1);
  let fit = $state<Fit>("width");
  let scale = $state(1);
  let loadError = $state<string | null>(null);
  /** Bumped on every layout, so anything placed over the pages is recomputed. */
  let layoutSeq = $state(0);
  const tasks = new Map<number, RenderTask>();
  const drawn = new Map<number, { page: PDFPageProxy; scale: number }>(); // by page index: what its canvas shows
  let observer: IntersectionObserver;
  const visible = new Set<number>();
  let loadSeq = 0;

  const dpr = () => window.devicePixelRatio || 1;

  function computeScale(): number {
    if (typeof fit === "number") return fit;
    if (!pages[0]) return 1;
    // Hidden (editor-only layout): keep the last zoom until the viewer is shown again.
    if (scroller.clientWidth < 80) return scale > 0 ? scale : 1;
    const base = pages[0].getViewport({ scale: 1 });
    const width = scroller.clientWidth - 48;
    const height = scroller.clientHeight - 32;
    return fit === "width" ? width / base.width : Math.min(width / base.width, height / base.height);
  }

  async function openPdf(bytes: Uint8Array) {
    // pdf.js takes ownership of the buffer it is given, so pass a copy.
    const task = pdfjs.getDocument({ data: bytes.slice() });
    const pdf = await task.promise;
    return { task, pages: await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1))) };
  }

  async function load(bytes: Uint8Array, slices: ShownSlice[]) {
    const seq = ++loadSeq;
    // Keep the reader's place across recompiles, as a fraction of total height.
    const ratio = scroller.scrollHeight > 0 ? scroller.scrollTop / scroller.scrollHeight : 0;
    try {
      const wanted = [bytes, ...slices.map((s) => s.bytes)];
      const found = await Promise.all(wanted.map(async (b) => [b, opened.get(b) ?? (await openPdf(b))] as const));
      if (seq !== loadSeq) {
        for (const [b, pdf] of found) if (opened.get(b) !== pdf) pdf.task.destroy();
        return;
      }
      const old = opened;
      opened = new Map(found);
      const docs = found.map(([, pdf]) => pdf.pages);
      const before = pages.length;
      pages = arrange(docs[0].length, slices).map((p) => docs[p.slice === null ? 0 : p.slice + 1][p.page]);
      pageCount = pages.length;
      loadError = null;
      const top = scroller.scrollTop;
      layout();
      // While typing, what is on screen stays put even when the document grows.
      scroller.scrollTop = before && app.settings.livePreview ? top : ratio * scroller.scrollHeight;
      for (const [b, pdf] of old) if (opened.get(b) !== pdf) pdf.task.destroy();
    } catch (e) {
      loadError = String(e);
    }
  }

  /** Create or resize a placeholder box for every page, then draw the visible ones. */
  function layout() {
    scale = computeScale();
    for (const t of tasks.values()) t.cancel();
    tasks.clear();
    visible.clear();
    observer.disconnect();
    while (pagesEl.children.length > pages.length) {
      pagesEl.lastElementChild!.remove();
      drawn.delete(pagesEl.children.length);
    }
    pages.forEach((page, i) => {
      let box = pagesEl.children[i] as HTMLDivElement | undefined;
      if (!box) {
        box = document.createElement("div");
        box.className = "page";
        box.dataset.index = String(i);
        box.appendChild(document.createElement("canvas"));
        pagesEl.appendChild(box);
      }
      const vp = page.getViewport({ scale });
      box.style.width = `${vp.width}px`;
      box.style.height = `${vp.height}px`;
      observer.observe(box);
    });
    layoutSeq++;
  }

  /** Draw the pages in view first; the ones just outside wait, as all share one thread. */
  function drawSoon(indexes: number[]) {
    const from = scroller.scrollTop;
    const inView = (i: number) => {
      const el = pagesEl.children[i] as HTMLElement | undefined;
      return !!el && el.offsetTop < from + scroller.clientHeight && el.offsetTop + el.offsetHeight > from;
    };
    const first = indexes.filter(inView);
    const later = () => indexes.forEach((i) => !first.includes(i) && visible.has(i) && draw(i));
    void Promise.all(first.map(draw)).then(later);
  }

  function draw(i: number): Promise<void> | undefined {
    const page = pages[i];
    const box = pagesEl.children[i] as HTMLDivElement | undefined;
    const now = drawn.get(i);
    if (!page || !box || (now?.page === page && now.scale === scale)) return;
    tasks.get(i)?.cancel();
    const at = scale;
    const vp = page.getViewport({ scale: scale * dpr() });
    // Draw into a fresh canvas and swap it in, so the old image stays until the new one is ready.
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    const task = page.render({ canvas, viewport: vp });
    tasks.set(i, task);
    return task.promise
      .then(() => {
        box.replaceChildren(canvas);
        drawn.set(i, { page, scale: at });
      })
      .catch(() => {})
      .finally(() => { if (tasks.get(i) === task) tasks.delete(i); });
  }

  function onScroll() {
    const mid = scroller.scrollTop + scroller.clientHeight / 3;
    let acc = 0;
    for (let i = 0; i < pagesEl.children.length; i++) {
      const el = pagesEl.children[i] as HTMLElement;
      if (el.offsetTop + el.offsetHeight > mid) { currentPage = i + 1; return; }
      acc = i;
    }
    currentPage = acc + 1;
  }

  // The ← arrow on the divider: find the source of the text a third of the way
  // down the visible part of the PDF, at the middle of the page.
  $effect(() => {
    if (!app.viewToSourceAsk) return;
    untrack(() => {
      const view = scroller.getBoundingClientRect();
      const y = view.top + view.height / 3;
      const boxes = [...pagesEl.children] as HTMLElement[];
      const box = boxes.find((b) => b.getBoundingClientRect().bottom > y) ?? boxes[boxes.length - 1];
      if (!box) return;
      const rect = box.getBoundingClientRect();
      const p = clickToPdf(rect.left + rect.width / 2, Math.min(Math.max(y, rect.top), rect.bottom), rect, scale);
      app.syncToSource(Number(box.dataset.index) + 1, p.x, p.y);
    });
  });

  /** Double-click a page: find the source line that produced that spot. */
  function onDblClick(e: MouseEvent) {
    const box = (e.target as HTMLElement).closest<HTMLElement>(".page");
    if (!box) return;
    // The box is exactly the page at the current zoom, so its rect maps straight to PDF points.
    const { x, y } = clickToPdf(e.clientX, e.clientY, box.getBoundingClientRect(), scale);
    app.syncToSource(Number(box.dataset.index) + 1, x, y);
  }

  // Briefly flash the area a source line was typeset into. The target is kept
  // in PDF points and placed from the current zoom, so it stays on the line
  // when you zoom, refit or the PDF is rebuilt while it shows.
  let target = $state<{ page: number; x: number; y: number; width: number; height: number; key: number } | null>(null);

  function placed(t: NonNullable<typeof target>) {
    const box = pagesEl?.children[t.page - 1] as HTMLElement | undefined;
    if (!box) return null;
    return pdfToScreen(t, { left: box.offsetLeft, top: box.offsetTop }, scale);
  }

  const flash = $derived.by(() => {
    layoutSeq; // re-place after every layout
    return target ? placed(target) : null;
  });

  $effect(() => {
    const t = app.pdfTarget;
    if (!t) return;
    // Only a new jump scrolls; zooming afterwards must not pull the view back.
    untrack(() => {
      if (!pages.length) return;
      target = { ...t, key: t.seq };
      const area = placed(target);
      if (area) {
        const to = scrollFor(area, { width: scroller.clientWidth, height: scroller.clientHeight, scrollLeft: scroller.scrollLeft });
        scroller.scrollTo({ ...to, behavior: "smooth" });
      }
      const seq = t.seq;
      setTimeout(() => { if (target?.key === seq) target = null; }, 1600);
    });
  });

  /**
   * Change the zoom or fit while keeping the spot under (clientX, clientY) where
   * it is on screen: the pointer for ctrl+wheel and pinches, the middle of the
   * view for the buttons. Without a page there, fall back to the old position.
   */
  function relayoutKeeping(clientX: number, clientY: number, apply: () => void) {
    const view = scroller.getBoundingClientRect();
    const at = { x: clientX - view.left, y: clientY - view.top };
    const hit = [...pagesEl.children].findIndex((el) => {
      const r = el.getBoundingClientRect();
      return clientY >= r.top && clientY <= r.bottom;
    });
    const box = pagesEl.children[hit] as HTMLElement | undefined;
    const point = box ? clickToPdf(scroller.scrollLeft + at.x, scroller.scrollTop + at.y, { left: box.offsetLeft, top: box.offsetTop }, scale) : null;
    const ratio = scroller.scrollTop / Math.max(1, scroller.scrollHeight);
    apply();
    layout();
    if (point && box) {
      const to = scrollKeeping(point, { left: box.offsetLeft, top: box.offsetTop }, scale, at);
      scroller.scrollLeft = to.left;
      scroller.scrollTop = to.top;
    } else {
      scroller.scrollTop = ratio * scroller.scrollHeight;
    }
  }

  function viewCenter(): [number, number] {
    const r = scroller.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }

  function zoomTo(next: number, at: [number, number] = viewCenter()) {
    next = Math.min(4, Math.max(0.25, next));
    if (next === scale && fit === next) return;
    relayoutKeeping(at[0], at[1], () => (fit = next));
  }

  const zoom = (step: number) => zoomTo(Math.round((scale + step) * 100) / 100);

  function setFit(f: Fit) {
    relayoutKeeping(...viewCenter(), () => (fit = f));
  }

  function onWheel(e: WheelEvent) {
    if (!(e.ctrlKey || e.metaKey)) return lookAround();
    e.preventDefault();
    zoomTo(scale * wheelZoomFactor(e.deltaY, e.deltaMode), [e.clientX, e.clientY]);
  }

  onMount(() => {
    observer = new IntersectionObserver(
      (entries) => {
        const near: number[] = [];
        for (const en of entries) {
          const i = Number((en.target as HTMLElement).dataset.index);
          if (en.isIntersecting) { visible.add(i); near.push(i); } else visible.delete(i);
        }
        drawSoon(near);
      },
      { root: scroller, rootMargin: "600px 0px" },
    );
    const resize = new ResizeObserver(() => {
      if (typeof fit !== "number" && pages.length && Math.abs(computeScale() - scale) > 0.01) layout();
    });
    resize.observe(scroller);
    return () => {
      resize.disconnect();
      observer.disconnect();
      for (const pdf of opened.values()) pdf.task.destroy();
    };
  });

  $effect(() => {
    const bytes = app.pdf;
    const slices = app.pdfSlices;
    if (bytes) load(bytes, slices);
  });

  // Keep the line being typed in view, unless the user is reading elsewhere in the
  // PDF; then only once they go on in another part of the text.
  let reading: { path: string | null; line: number } | null = null;
  function lookAround() {
    reading = { path: app.active, line: app.cursorLine };
  }
  $effect(() => {
    const spot = app.pdfFollow;
    if (!spot) return;
    untrack(() => {
      if (reading && reading.path === spot.path && Math.abs(reading.line - spot.line) < 25) return;
      reading = null;
      const area = placed({ ...spot, key: 0 });
      if (!area || scroller.clientHeight < 80) return;
      const inView = area.top + area.height > scroller.scrollTop + 8 && area.top < scroller.scrollTop + scroller.clientHeight - 8;
      if (!inView) scroller.scrollTo({ ...scrollFor(area, { width: scroller.clientWidth, height: scroller.clientHeight, scrollLeft: scroller.scrollLeft }), behavior: "smooth" });
    });
  });
</script>

<div class="viewer">
  <div class="tools">
    <div class="left">
      <span class="pages">{pageCount ? `${currentPage} / ${pageCount}` : ""}</span>
      <button class="btn live" class:on={app.settings.livePreview} aria-pressed={app.settings.livePreview} aria-label="Live preview"
        title={!app.settings.livePreview ? "Live preview: let the PDF follow while you type" : live.waiting ? "Something isn't finished yet. The PDF shows it as it last worked. Click to turn off live preview" : "The PDF follows while you type. Click to turn off live preview"}
        onclick={() => app.updateSettings({ livePreview: !app.settings.livePreview })}><span class="dot" class:wait={live.waiting}></span>Live</button>
      {#if app.settings.livePreview && live.waiting}<span class="hint">Waiting for you to finish</span>{/if}
    </div>
    <div class="zoom">
      <button class="btn" title="Zoom out" onclick={() => zoom(-0.1)}>−</button>
      <span class="pct">{Math.round(scale * 100)}%</span>
      <button class="btn" title="Zoom in" onclick={() => zoom(0.1)}>+</button>
      <button class="btn icon" class:on={fit === "width"} title="Fit width" aria-label="Fit width" aria-pressed={fit === "width"} onclick={() => setFit("width")}><Icon name="fit-width" /></button>
      <button class="btn icon" class:on={fit === "page"} title="Whole page" aria-label="Whole page" aria-pressed={fit === "page"} onclick={() => setFit("page")}><Icon name="fit-page" /></button>
      <!-- Only shown in the dark theme: dark pages, or white pages as they'll print. -->
      <button class="btn icon pdfmode" title={app.settings.pdfDark ? "Show white pages" : "Show dark pages"}
        aria-label={app.settings.pdfDark ? "Show white PDF pages" : "Show dark PDF pages"}
        onclick={() => app.updateSettings({ pdfDark: !app.settings.pdfDark })}><Icon name={app.settings.pdfDark ? "sun" : "moon"} /></button>
    </div>
  </div>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="scroller" bind:this={scroller} onscroll={onScroll} onwheel={onWheel} onpointerdown={lookAround} ondblclick={onDblClick} title="Double-click to jump to the source">
    <div class="pages-wrap" class:dark-pages={app.settings.pdfDark} bind:this={pagesEl}></div>
    {#if flash}
      {#key target?.key}
        <div class="flash" style:left="{flash.left}px" style:top="{flash.top}px" style:width="{flash.width}px" style:height="{flash.height}px"></div>
      {/key}
    {/if}
    {#if !app.pdf}
      <div class="empty">
        <div class="sheet">
          <Icon name="page" size={28} />
          {#if app.building}
            <p>Typesetting…</p>
          {:else}
            <p>Your PDF will appear here.</p>
            <span>Press <kbd>Ctrl ↵</kbd> to compile.</span>
          {/if}
        </div>
      </div>
    {/if}
    {#if loadError}<p class="error">Couldn't show this PDF: {loadError}</p>{/if}
  </div>
</div>

<style>
  .viewer { height: 100%; display: flex; flex-direction: column; background: var(--paper-sunk); }
  .tools {
    height: 37px; flex: none; display: flex; align-items: center; justify-content: space-between;
    padding: 0 10px; border-bottom: 1px solid var(--rule); background: var(--paper);
  }
  .pages { color: var(--ink-faint); font-variant-numeric: tabular-nums; }
  .left { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .live { height: 24px; padding: 0 8px; gap: 6px; color: var(--ink-faint); }
  .live.on { color: var(--ink); }
  .live .dot { width: 7px; height: 7px; border-radius: 50%; border: 1.5px solid currentColor; }
  .live.on .dot { border: 0; background: #16a34a; }
  .live.on .dot.wait { background: #f59e0b; }
  .hint { font-size: 12px; color: var(--ink-faint); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .zoom { display: flex; align-items: center; gap: 2px; }
  .zoom .btn { height: 24px; padding: 0 8px; }
  .zoom .btn.on { color: var(--accent); background: var(--accent-soft); }
  .zoom .btn.icon { width: 28px; padding: 0; display: grid; place-items: center; }
  .pct { width: 44px; text-align: center; color: var(--ink-soft); font-variant-numeric: tabular-nums; }
  .scroller { flex: 1; overflow: auto; position: relative; }
  .flash {
    position: absolute; pointer-events: none; border-radius: 4px;
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    outline: 2px solid var(--accent);
    animation: fade 1.6s ease-out forwards;
  }
  @keyframes fade { 0%, 60% { opacity: 1; } 100% { opacity: 0; } }
  .pages-wrap { position: relative; display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 16px 24px 40px; width: max-content; min-width: 100%; }
  .pages-wrap :global(.page) {
    background: white; flex: none;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.08), 0 12px 28px rgb(0 0 0 / 0.08);
  }
  .pages-wrap :global(canvas) { width: 100%; height: 100%; display: block; }
  :global([data-theme="dark"]) .pages-wrap.dark-pages :global(.page) { filter: invert(0.88) hue-rotate(180deg); }
  .zoom .btn.icon.pdfmode { display: none; }
  :global([data-theme="dark"]) .zoom .btn.icon.pdfmode { display: grid; }
  .empty { position: absolute; inset: 0; display: grid; place-items: center; }
  .sheet {
    width: 62%; aspect-ratio: 1 / 1.414;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
    background: var(--paper-raised); color: var(--ink-faint);
    border-radius: 3px; box-shadow: 0 1px 2px rgb(0 0 0 / 0.06), 0 18px 40px rgb(0 0 0 / 0.08);
  }
  .sheet p { font: 16px var(--font-display); color: var(--ink-soft); margin: 6px 0 0; }
  .sheet span { font-size: 12px; }
  .error { color: var(--danger); text-align: center; }
</style>
