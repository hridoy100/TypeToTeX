<script lang="ts">
  // Hand-drawn 16px stroke icons, so the app needs no icon library.
  const paths: Record<string, string> = {
    folder: "M2 4.5h4l1.5 1.5H14v6.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z",
    "folder-open": "M2 4.5h4l1.5 1.5H13v1.5M2 12.5l1.8-5h10.7l-1.8 5z M2 4.5v8",
    file: "M4 2h5l3 3v9H4z M9 2v3h3",
    tex: "M4 2h5l3 3v9H4z M6 9h4 M8 9v3",
    plus: "M8 3v10 M3 8h10",
    "folder-plus": "M2 4.5h4l1.5 1.5H14v6.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z M8 8v3 M6.5 9.5h3",
    chevron: "M6 4l4 4-4 4",
    minus: "M4 8h8",
    upload: "M8 10.5V3 M5 6l3-3 3 3 M3 10.5v2a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-2",
    "upload-folder": "M2 4.5h4l1.5 1.5H14v6.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z M8 12V8.5 M6.5 10 8 8.5 9.5 10",
    play: "M5 3.5v9l7-4.5z",
    files: "M3 3h4l1 1h5v8H3z",
    close: "M4 4l8 8 M12 4l-8 8",
    sun: "M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M8 1v1.5 M8 13.5V15 M1 8h1.5 M13.5 8H15 M3 3l1 1 M12 12l1 1 M3 13l1-1 M12 4l1-1",
    moon: "M13 9.5A5.5 5.5 0 1 1 6.5 3a4.5 4.5 0 0 0 6.5 6.5z",
    page: "M3.5 2h9v12h-9z M5.5 5h5 M5.5 7.5h5 M5.5 10h3",
    trash: "M3 4.5h10 M6 4.5V3h4v1.5 M4.5 4.5l.7 9h5.6l.7-9",
    edit: "M3 13l.5-2.5L10.5 3.5l2 2L5.5 12.5z",
    back: "M10 3L5 8l5 5",
    refresh: "M13 8a5 5 0 1 1-1.5-3.5 M13 2.5v3h-3",
    bolt: "M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z",
    gear: "M12.66 6.49 L14.25 6.63 L14.25 9.37 L12.66 9.51 L12.37 10.22 L13.39 11.45 L11.45 13.39 L10.22 12.37 L9.51 12.66 L9.37 14.25 L6.63 14.25 L6.49 12.66 L5.78 12.37 L4.55 13.39 L2.61 11.45 L3.63 10.22 L3.34 9.51 L1.75 9.37 L1.75 6.63 L3.34 6.49 L3.63 5.78 L2.61 4.55 L4.55 2.61 L5.78 3.63 L6.49 3.34 L6.63 1.75 L9.37 1.75 L9.51 3.34 L10.22 3.63 L11.45 2.61 L13.39 4.55 L12.37 5.78z M8 5.8a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 1 0 0-4.4z",
    sync: "M2.5 7a5.5 5.5 0 0 1 10-2.5 M12.5 2v2.5H10 M13.5 9a5.5 5.5 0 0 1-10 2.5 M3.5 14v-2.5H6",
    "layout-editor": "M2.5 3h11v10h-11z M5 6h6 M5 8.5h6 M5 11h3.5",
    "layout-side": "M2.5 3h11v10h-11z M8 3v10",
    "layout-stacked": "M2.5 3h11v10h-11z M2.5 8h11",
    "layout-pdf": "M4 2h5.5l2.5 2.5V14H4z M9.5 2v2.5H12 M6 8h4 M6 10.5h4",
    "fit-width": "M2 3v10 M14 3v10 M4.5 8h7 M6.5 6l-2 2 2 2 M9.5 6l2 2-2 2",
    "fit-page": "M5.5 4.5h5v7h-5z M2 5V2h3 M14 5V2h-3 M2 11v3h3 M14 11v3h-3",
    image: "M2.5 3h11v10h-11z M2.5 11l3.5-3.5 3 3 1.5-1.5 3 3 M10.5 6.2a.8.8 0 1 0 0 .1",
    "arrow-right": "M3 8h10 M9 4l4 4-4 4",
    "arrow-left": "M13 8H3 M7 4 3 8l4 4",
    update: "M8 2.5v7 M5 6.5l3 3 3-3 M3 11v1.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V11",
    swap: "M2.5 5.5h10 M10 3l2.5 2.5L10 8 M13.5 10.5h-10 M6 8l-2.5 2.5L6 13",
    menu: "M2.5 4h11 M2.5 8h11 M2.5 12h11",
    search: "M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z M10.3 10.3 13.5 13.5",
    outline: "M2.5 3.5h1 M6 3.5h7.5 M4.5 8h1 M8 8h5.5 M4.5 12.5h1 M8 12.5h5.5",
    comment: "M2.5 3h11v7.5H7.5L4.5 13v-2.5h-2z M5 5.8h6 M5 8h4",
    share: "M6.5 7.5a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z M2 13c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4 M12.5 5v4 M10.5 7h4",
    history: "M3 4.2V7h2.8 M3.2 7A5.2 5.2 0 1 1 3 9.5 M8 5.2V8l2 1.4",
    check: "M3 8.5l3.2 3.2L13 5",
    alert: "M8 2.5 14 13H2z M8 6.5v3 M8 11.2v.1",
    copy: "M5.5 5.5h7.5v8H5.5z M3 10.5V2.5h7.5",
    "panel-left": "M2.5 3h11v10h-11z M6 3v10",
    pause: "M5.5 3.5v9 M10.5 3.5v9",
    "section-back": "M12.5 3L7.5 8l5 5 M4 3v10",
    "section-next": "M3.5 3l5 5-5 5 M12 3v10",
    speaker: "M2.5 6h2.5l3.5-3v10L5 10H2.5z M10.8 5.8a3 3 0 0 1 0 4.4 M12.6 4a5.6 5.6 0 0 1 0 8",
    sparkle: "M8 2l1.5 4.5L14 8l-4.5 1.5L8 14l-1.5-4.5L2 8l4.5-1.5z",
  };
  // Filled shapes, drawn with fill instead of a stroke.
  const filled: Record<string, string> = {
    "play-fill": "M5 3.2v9.6a.6.6 0 0 0 .9.5l7.4-4.8a.6.6 0 0 0 0-1L5.9 2.7a.6.6 0 0 0-.9.5z",
  };
  let { name, size = 16 }: { name: string; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#if filled[name]}<path d={filled[name]} fill="currentColor" stroke="none" />{:else}<path d={paths[name] ?? paths.file} />{/if}
</svg>
