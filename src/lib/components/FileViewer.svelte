<script lang="ts">
  // Read-only view of an image or PDF from the project, opened from the file tree.
  import * as pdfjs from "pdfjs-dist";
  import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
  import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
  import Icon from "./Icon.svelte";
  import { api } from "../api";
  import { app } from "../store.svelte";
  import { basename, imageMime, viewKind } from "../paths";

  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  let { path }: { path: string } = $props();

  const kind = $derived(viewKind(path));
  /** "fit" scales to the pane; a number is a zoom factor (1 = actual size). */
  let zoom = $state<"fit" | number>("fit");
  let url = $state<string | null>(null);
  let error = $state<string | null>(null);
  let natural = $state<{ w: number; h: number } | null>(null);
  let bytes = $state(0);
  let pdf = $state<PDFDocumentProxy | null>(null);
  let scroller = $state<HTMLDivElement>();
  let pagesEl = $state<HTMLDivElement>();
  let paneWidth = $state(0);

  // Load the file, and load it again when it changes on disk.
  $effect(() => {
    const p = path;
    void (app.diskReload?.path === p ? app.diskReload.seq : 0);
    let cancelled = false;
    let made: string | null = null;
    let task: PDFDocumentLoadingTask | null = null;
    error = null;
    api.readBinary(p).then(async (data) => {
      if (cancelled) return;
      bytes = data.byteLength;
      if (viewKind(p) === "pdf") {
        task = pdfjs.getDocument({ data: data.slice() });
        const doc = await task.promise;
        if (!cancelled) pdf = doc;
      } else {
        made = URL.createObjectURL(new Blob([data.slice()], { type: imageMime(p) }));
        url = made;
      }
    }).catch((e) => { if (!cancelled) error = String(e); });
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
      task?.destroy();
      url = null;
      pdf = null;
      natural = null;
    };
  });

  // Reset zoom when switching files.
  $effect(() => { void path; zoom = "fit"; });

  // Draw PDF pages at the current width.
  $effect(() => {
    const doc = pdf, host = pagesEl, width = paneWidth, z = zoom;
    if (!doc || !host || width < 80) return;
    let stop = false;
    (async () => {
      const dpr = window.devicePixelRatio || 1;
      const canvases: HTMLCanvasElement[] = [];
      for (let i = 1; i <= doc.numPages && !stop; i++) {
        const page = await doc.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const scale = z === "fit" ? (width - 48) / base.width : z;
        const vp = page.getViewport({ scale: scale * dpr });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        canvas.style.width = `${vp.width / dpr}px`;
        canvas.style.height = `${vp.height / dpr}px`;
        await page.render({ canvas, viewport: vp }).promise.catch(() => {});
        canvases.push(canvas);
      }
      if (!stop) host.replaceChildren(...canvases);
    })();
    return () => { stop = true; };
  });

  function zoomBy(f: number) {
    const current = typeof zoom === "number" ? zoom : currentScale();
    zoom = Math.min(8, Math.max(0.1, Math.round(current * f * 100) / 100));
  }

  function currentScale(): number {
    if (kind === "image" && natural && scroller) {
      return Math.min(1, (scroller.clientWidth - 48) / natural.w, (scroller.clientHeight - 48) / natural.h);
    }
    return 1;
  }

  const size = $derived(bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
  const meta = $derived([
    natural && `${natural.w} × ${natural.h} px`,
    pdf && `${pdf.numPages} ${pdf.numPages === 1 ? "page" : "pages"}`,
    bytes ? size : null,
    "read only",
  ].filter(Boolean).join(" · "));
  const label = $derived(zoom === "fit" ? "Fit" : `${Math.round(zoom * 100)}%`);
</script>

<div class="viewer">
  <div class="bar">
    <span class="name" title={path}>{basename(path)}</span>
    <span class="meta">{meta}
    </span>
    <span class="tools">
      <button class="btn icon" aria-label="Zoom out" title="Zoom out" onclick={() => zoomBy(1 / 1.25)}><Icon name="minus" /></button>
      <button class="btn ghost zoomlabel" title="Fit to the pane" onclick={() => (zoom = "fit")}>{label}</button>
      <button class="btn icon" aria-label="Zoom in" title="Zoom in" onclick={() => zoomBy(1.25)}><Icon name="plus" /></button>
      {#if kind === "image"}
        <button class="btn ghost" title="Actual size" onclick={() => (zoom = 1)}>100%</button>
      {/if}
    </span>
  </div>
  <div class="stage" class:checker={kind === "image"} bind:this={scroller} bind:clientWidth={paneWidth}>
    {#if error}
      <p class="msg">Couldn't open {basename(path)}: {error}</p>
    {:else if kind === "image" && url}
      <img
        src={url}
        alt={basename(path)}
        class:fit={zoom === "fit"}
        style:width={typeof zoom === "number" && natural ? `${natural.w * zoom}px` : null}
        onload={(e) => { const img = e.currentTarget as HTMLImageElement; natural = { w: img.naturalWidth, h: img.naturalHeight }; }}
        onerror={() => (error = "this image format can't be shown")}
      />
    {:else if kind === "pdf"}
      <div class="pages" bind:this={pagesEl}></div>
    {/if}
  </div>
</div>

<style>
  .viewer { position: absolute; inset: 0; display: flex; flex-direction: column; background: var(--paper-raised); z-index: 2; }
  .bar { display: flex; align-items: center; gap: 12px; padding: 6px 10px; border-bottom: 1px solid var(--rule); min-height: 40px; }
  .name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .meta { color: var(--ink-faint); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; }
  .tools { display: flex; align-items: center; gap: 2px; }
  .zoomlabel { min-width: 52px; font-variant-numeric: tabular-nums; }
  .stage { flex: 1; overflow: auto; display: flex; padding: 24px; background: var(--paper-sunk); }
  .stage.checker {
    background-color: var(--paper-sunk);
    background-image: linear-gradient(45deg, color-mix(in srgb, var(--rule) 60%, transparent) 25%, transparent 25%, transparent 75%, color-mix(in srgb, var(--rule) 60%, transparent) 75%),
      linear-gradient(45deg, color-mix(in srgb, var(--rule) 60%, transparent) 25%, transparent 25%, transparent 75%, color-mix(in srgb, var(--rule) 60%, transparent) 75%);
    background-size: 20px 20px;
    background-position: 0 0, 10px 10px;
  }
  img { margin: auto; display: block; box-shadow: 0 1px 4px rgb(0 0 0 / 0.15); image-rendering: auto; }
  img.fit { max-width: 100%; max-height: 100%; object-fit: contain; }
  .pages { margin: 0 auto; display: flex; flex-direction: column; align-items: center; gap: 16px; }
  .pages :global(canvas) { background: white; box-shadow: 0 1px 4px rgb(0 0 0 / 0.2); }
  .msg { margin: auto; color: var(--ink-soft); }
</style>
