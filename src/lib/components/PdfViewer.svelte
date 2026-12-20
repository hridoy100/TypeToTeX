<script lang="ts">
  // PDF preview built on pdf.js. Pages are laid out at once (so scrolling is
  // stable) but only drawn when they come near the viewport.
  import { onMount, untrack } from "svelte";
  import { clickToPdf, pdfToScreen, scrollFor, scrollKeeping, wheelZoomFactor } from "../pdf/geometry";
  import * as pdfjs from "pdfjs-dist";
  import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
  import type { PDFDocumentLoadingTask, PDFPageProxy, RenderTask } from "pdfjs-dist";
  import Icon from "./Icon.svelte";
  import { app } from "../store.svelte";

  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  type Fit = "width" | "page" | number;

  let scroller: HTMLDivElement;
  let pagesEl: HTMLDivElement;
  let loading: PDFDocumentLoadingTask | null = null;
  let pages: PDFPageProxy[] = [];
  let pageCount = $state(0);
  let currentPage = $state(1);
  let fit = $state<Fit>("width");
  let scale = $state(1);
  let loadError = $state<string | null>(null);
  /** Bumped on every layout, so anything placed over the pages is recomputed. */
  let layoutSeq = $state(0);
  const tasks = new Map<number, RenderTask>();
  const drawnAt = new Map<number, number>(); // page index -> scale it was drawn at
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

  async function load(bytes: Uint8Array) {
    const seq = ++loadSeq;
    // Keep the reader's place across recompiles, as a fraction of total height.
    const ratio = scroller.scrollHeight > 0 ? scroller.scrollTop / scroller.scrollHeight : 0;
    try {
      // pdf.js takes ownership of the buffer it is given, so pass a copy.
      const task = pdfjs.getDocument({ data: bytes.slice() });
      const next = await task.promise;
      const nextPages = await Promise.all(Array.from({ length: next.numPages }, (_, i) => next.getPage(i + 1)));
      if (seq !== loadSeq) return void task.destroy();
      const old = loading;
      loading = task;
      pages = nextPages;
      pageCount = next.numPages;
      loadError = null;
      layout();
      scroller.scrollTop = ratio * scroller.scrollHeight;
      old?.destroy();
    } catch (e) {
      loadError = String(e);
    }
  }

  /** Create or resize a placeholder box for every page, then draw the visible ones. */
  function layout() {
    scale = computeScale();
    for (const t of tasks.values()) t.cancel();
    tasks.clear();
    drawnAt.clear();
    visible.clear();
    observer.disconnect();
    while (pagesEl.children.length > pages.length) pagesEl.lastElementChild!.remove();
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

  function draw(i: number) {
    const page = pages[i];
    const box = pagesEl.children[i] as HTMLDivElement | undefined;
    if (!page || !box || drawnAt.get(i) === scale) return;
    tasks.get(i)?.cancel();
    const vp = page.getViewport({ scale: scale * dpr() });
    // Draw into a fresh canvas and swap it in, so the old image stays until the new one is ready.
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    const task = page.render({ canvas, viewport: vp });
    tasks.set(i, task);
    task.promise
      .then(() => {
        box.replaceChildren(canvas);
        drawnAt.set(i, scale);
      })
      .catch(() => {})
      .finally(() => tasks.get(i) === task && tasks.delete(i));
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
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    zoomTo(scale * wheelZoomFactor(e.deltaY, e.deltaMode), [e.clientX, e.clientY]);
  }

  onMount(() => {
    observer = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          const i = Number((en.target as HTMLElement).dataset.index);
          if (en.isIntersecting) { visible.add(i); draw(i); } else visible.delete(i);
        }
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
      loading?.destroy();
    };
  });

  $effect(() => {
    const bytes = app.pdf;
    if (bytes) load(bytes);
  });
</script>

<div class="viewer">
  <div class="tools">
    <span class="pages">{pageCount ? `${currentPage} / ${pageCount}` : ""}</span>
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
  <div class="scroller" bind:this={scroller} onscroll={onScroll} onwheel={onWheel} ondblclick={onDblClick} title="Double-click to jump to the source">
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
