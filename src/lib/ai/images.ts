// A figure's image as a picture a vision model can take: PNG, at most MAX pixels on a side.
// PDF figures are drawn from their first page; EPS can't be read in the browser.

const MAX = 1024;
/** pdf.js draws a page for the screen frame by frame, which stops while the tab is hidden; for print it doesn't wait. */
const DRAW = "print";

/** Extensions TeX tries, in order, for a graphic named without one. */
export const GRAPHIC_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".svg"];

async function toPng(source: CanvasImageSource, width: number, height: number, max = MAX): Promise<Blob> {
  const scale = Math.min(1, max / Math.max(width, height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const ctx = canvas.getContext("2d")!;
  // Transparent figures read as black on black for some models: put them on white.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.convertToBlob({ type: "image/png" });
}

async function pdfPage(bytes: Uint8Array): Promise<Blob> {
  const pdfjs = await import("pdfjs-dist");
  const { default: workerUrl } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: bytes.slice() });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(4, MAX / Math.max(base.width, base.height)) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport, background: "#ffffff", intent: DRAW }).promise;
    return toPng(canvas, canvas.width, canvas.height);
  } finally {
    await task.destroy();
  }
}

/**
 * The words printed in a PDF figure (labels, legends, axis ticks), in reading order, or "" for
 * a figure that has none (a scan or a photo). Matplotlib, draw.io and the like keep them as text.
 */
export async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const { default: workerUrl } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: bytes.slice() });
  try {
    const page = await (await task.promise).getPage(1);
    const content = await page.getTextContent();
    const words: string[] = [];
    for (const item of content.items) {
      if (!("str" in item)) continue;
      const text = item.str.trim();
      if (text) words.push(text);
      else if (item.hasEOL && words.length) words.push("|");
    }
    return words.join(" ").replace(/(\s*\|\s*)+/g, " | ").replace(/^\s*\|\s*|\s*\|\s*$/g, "").trim();
  } finally {
    await task.destroy();
  }
}

/** The picture in an image file's bytes, or null for a kind the browser can't draw. */
export async function figureImage(path: string, bytes: Uint8Array): Promise<Blob | null> {
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  if (ext === ".pdf") return pdfPage(bytes);
  const type = ext === ".png" ? "image/png" : ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".svg" ? "image/svg+xml" : null;
  if (!type) return null;
  const blob = new Blob([bytes.slice()], { type });
  if (type === "image/svg+xml") {
    // createImageBitmap doesn't take SVG: draw it through an <img>.
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return toPng(img, img.naturalWidth || MAX, img.naturalHeight || MAX);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const bitmap = await createImageBitmap(blob);
  try {
    return toPng(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

/** A picture from the clipboard or a file, on white, as a PNG at most `max` pixels on a side. */
export async function plainPicture(blob: Blob, max: number): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  try {
    return await toPng(bitmap, bitmap.width, bitmap.height, max);
  } finally {
    bitmap.close();
  }
}

/** The printed part of a PDF's first page, cropped to its ink. `width` is its size on paper, in points. */
export async function croppedPage(bytes: Uint8Array, scale = 2.5): Promise<{ image: Blob; width: number } | null> {
  const pdfjs = await import("pdfjs-dist");
  const { default: workerUrl } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: bytes.slice() });
  try {
    const page = await (await task.promise).getPage(1);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport, background: "#ffffff", intent: DRAW }).promise;
    const { width, height } = canvas;
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
    let left = width, right = -1, top = height, bottom = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245) continue;
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        bottom = y;
      }
    }
    if (right < 0) return null;
    const pad = 10;
    const out = new OffscreenCanvas(right - left + 1 + 2 * pad, bottom - top + 1 + 2 * pad);
    const ctx = out.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, pad - left, pad - top);
    return { image: await out.convertToBlob({ type: "image/png" }), width: out.width / scale };
  } finally {
    await task.destroy();
  }
}
