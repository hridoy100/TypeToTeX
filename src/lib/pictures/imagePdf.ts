// A PNG or JPEG as a one-page PDF, without losing anything: a JPEG goes in as it is, a PNG's
// pixels are compressed the way PNG does it. The page is the size TeX gives the image itself
// (from its resolution, else 72 dots an inch), so swapping one for the other moves nothing.

export interface ImageInfo {
  /** As shown, in pixels. */
  width: number;
  height: number;
}

interface Picture extends ImageInfo {
  /** Dots per inch across and down. */
  dpi: [number, number];
  /** The image's dictionary entries and data, and the same for its transparency. */
  image: { dict: string; data: Uint8Array };
  mask?: { dict: string; data: Uint8Array };
  /** 1–8, as in Exif: how a camera held sideways wants the picture turned. */
  turn: number;
}

const BAD = "This picture is damaged, or isn't really a PNG or JPEG.";

export const isPng = (b: Uint8Array) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x);
export const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

async function through(data: Uint8Array, stream: GenericTransformStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream as ReadableWritablePair<Uint8Array, Uint8Array>)).arrayBuffer());
}
const deflate = (data: Uint8Array) => through(data, new CompressionStream("deflate"));

// ---- PNG --------------------------------------------------------------

interface Png {
  width: number;
  height: number;
  bits: number;
  /** 0 grey, 2 RGB, 3 palette, 4 grey and alpha, 6 RGB and alpha. */
  type: number;
  interlaced: boolean;
  palette: Uint8Array;
  trns: Uint8Array | null;
  dpi: [number, number];
  data: Uint8Array;
}

function readPng(b: Uint8Array): Png {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const png: Png = { width: 0, height: 0, bits: 8, type: 2, interlaced: false, palette: new Uint8Array(), trns: null, dpi: [72, 72], data: new Uint8Array() };
  const parts: Uint8Array[] = [];
  for (let at = 8; at + 12 <= b.length; ) {
    const size = view.getUint32(at);
    const name = String.fromCharCode(...b.subarray(at + 4, at + 8));
    const body = b.subarray(at + 8, at + 8 + size);
    if (body.length < size) break;
    if (name === "IHDR") [png.width, png.height, png.bits, png.type, png.interlaced] = [view.getUint32(at + 8), view.getUint32(at + 12), body[8], body[9], body[12] === 1];
    else if (name === "PLTE") png.palette = body;
    else if (name === "tRNS") png.trns = body;
    else if (name === "IDAT") parts.push(body);
    else if (name === "pHYs" && body[8] === 1) {
      const dpi = (n: number) => Math.round(n * 0.0254) || 72;
      png.dpi = [dpi(view.getUint32(at + 8)), dpi(view.getUint32(at + 12))];
    } else if (name === "IEND") break;
    at += 12 + size;
  }
  if (!png.width || !png.height || !parts.length || ![0, 2, 3, 4, 6].includes(png.type) || (png.type === 3 && !png.palette.length)) throw new Error(BAD);
  png.data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    png.data.set(p, at);
    at += p.length;
  }
  return png;
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const [x, y, z] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  return x <= y && x <= z ? a : y <= z ? b : c;
};

/** Undo PNG's row filters. Gives the rows' bytes without the filter bytes. */
function unfilter(raw: Uint8Array, start: number, rowBytes: number, rows: number, step: number): Uint8Array {
  const out = new Uint8Array(rowBytes * rows);
  for (let y = 0; y < rows; y++) {
    const kind = raw[start + y * (rowBytes + 1)];
    if (kind > 4) throw new Error(BAD);
    const from = start + y * (rowBytes + 1) + 1;
    const to = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const left = x >= step ? out[to + x - step] : 0;
      const up = y ? out[to + x - rowBytes] : 0;
      const corner = y && x >= step ? out[to + x - rowBytes - step] : 0;
      out[to + x] = raw[from + x] + (kind === 0 ? 0 : kind === 1 ? left : kind === 2 ? up : kind === 3 ? (left + up) >> 1 : paeth(left, up, corner));
    }
  }
  return out;
}

/** Filter rows for compression, choosing per row what tends to compress best, as PNG encoders do. */
function filter(data: Uint8Array, rowBytes: number, step: number): Uint8Array {
  const rows = data.length / rowBytes;
  const out = new Uint8Array((rowBytes + 1) * rows);
  const tries = [0, 1, 2, 4].map((kind) => ({ kind, row: new Uint8Array(rowBytes) }));
  for (let y = 0; y < rows; y++) {
    const at = y * rowBytes;
    let best = tries[0];
    let least = Infinity;
    for (const t of tries) {
      let sum = 0;
      for (let x = 0; x < rowBytes; x++) {
        const left = x >= step ? data[at + x - step] : 0;
        const up = y ? data[at + x - rowBytes] : 0;
        const guess = t.kind === 0 ? 0 : t.kind === 1 ? left : t.kind === 2 ? up : paeth(left, up, y && x >= step ? data[at + x - rowBytes - step] : 0);
        const v = (t.row[x] = data[at + x] - guess);
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < least) [best, least] = [t, sum];
    }
    out[y * (rowBytes + 1)] = best.kind;
    out.set(best.row, y * (rowBytes + 1) + 1);
  }
  return out;
}

// Adam7: where each pass starts, and its steps.
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

/** Every sample of the picture; `bytes` (1 or 2) each. Smaller ones get a byte of their own, unscaled. */
function samplesOf(png: Png, raw: Uint8Array): { data: Uint8Array; bytes: number } {
  const n = CHANNELS[png.type];
  const { width, height, bits } = png;
  const bytes = bits === 16 ? 2 : 1;
  const pixel = n * bytes;
  const data = new Uint8Array(width * height * pixel);
  let at = 0;
  for (const [x0, y0, dx, dy] of png.interlaced ? PASSES : [[0, 0, 1, 1]]) {
    const w = Math.ceil((width - x0) / dx);
    const h = Math.ceil((height - y0) / dy);
    if (w <= 0 || h <= 0) continue;
    const rowBytes = Math.ceil((w * n * bits) / 8);
    const rows = unfilter(raw, at, rowBytes, h, Math.max(1, (n * bits) >> 3));
    at += (rowBytes + 1) * h;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const to = ((y0 + y * dy) * width + x0 + x * dx) * pixel;
        if (bits >= 8) for (let k = 0; k < pixel; k++) data[to + k] = rows[y * rowBytes + x * pixel + k];
        else data[to] = (rows[y * rowBytes + ((x * bits) >> 3)] >> (8 - bits - ((x * bits) & 7))) & ((1 << bits) - 1);
      }
    }
  }
  return { data, bytes };
}

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

async function fromPng(b: Uint8Array): Promise<Picture> {
  const png = readPng(b);
  const { width, height, bits, type, palette, trns } = png;
  const n = CHANNELS[type];
  const raw = await through(png.data, new DecompressionStream("deflate")).catch(() => {
    throw new Error(BAD);
  });
  const sizeOf = (w: number, h: number) => (w > 0 && h > 0 ? (Math.ceil((w * n * bits) / 8) + 1) * h : 0);
  const needed = png.interlaced ? PASSES.reduce((sum, [x, y, dx, dy]) => sum + sizeOf(Math.ceil((width - x) / dx), Math.ceil((height - y) / dy)), 0) : sizeOf(width, height);
  if (raw.length < needed) throw new Error(BAD);

  const dict = (space: string, colors: number, depth: number, more = "") =>
    `/ColorSpace ${space} /BitsPerComponent ${depth} /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${colors} /BitsPerComponent ${depth} /Columns ${width} >>${more}`;
  const entries = Math.floor(palette.length / 3);
  const space = type === 3 ? `[/Indexed /DeviceRGB ${entries - 1} <${hex(palette.subarray(0, entries * 3))}>]` : type === 0 || type === 4 ? "/DeviceGray" : "/DeviceRGB";
  // One colour of a grey or RGB picture may stand for "see-through".
  const colors = type === 0 || type === 4 ? 1 : type === 3 ? 1 : 3;
  const key = trns && (type === 0 || type === 2) && trns.length >= colors * 2 ? Array.from({ length: colors }, (_, i) => (trns[i * 2] << 8) | trns[i * 2 + 1]) : null;
  const done = { width, height, dpi: png.dpi, turn: 1 };

  // The data as it is, when a PDF can hold it.
  if (!png.interlaced && type !== 4 && type !== 6 && !(type === 3 && trns)) {
    return { ...done, image: { dict: dict(space, colors, bits, key ? ` /Mask [${key.flatMap((v) => [v, v]).join(" ")}]` : ""), data: png.data } };
  }

  const { data, bytes } = samplesOf(png, raw);
  const pixels = width * height;
  const pack = async (samples: Uint8Array, colorSpace: string, channels: number, size: number, more = "") =>
    ({ dict: dict(colorSpace, channels, size * 8, more), data: await deflate(filter(samples, width * channels * size, channels * size)) });

  if (type === 3) {
    const image = await pack(data, space, 1, 1);
    if (!trns) return { ...done, image };
    const alpha = data.map((i) => trns[i] ?? 255);
    return { ...done, image, mask: alpha.some((a) => a < 255) ? await pack(alpha, "/DeviceGray", 1, 1) : undefined };
  }
  if (type === 0 || type === 2) {
    const scale = bits < 8 ? 255 / ((1 << bits) - 1) : 1;
    if (scale !== 1) data.forEach((v, i) => (data[i] = v * scale));
    return { ...done, image: await pack(data, space, colors, bytes, key ? ` /Mask [${key.flatMap((v) => [v * scale, v * scale]).join(" ")}]` : "") };
  }
  // Colour and transparency are kept apart in a PDF.
  const color = new Uint8Array(pixels * colors * bytes);
  const alpha = new Uint8Array(pixels * bytes);
  const step = n * bytes;
  const own = colors * bytes;
  let clear = false;
  for (let i = 0; i < pixels; i++) {
    for (let k = 0; k < own; k++) color[i * own + k] = data[i * step + k];
    for (let k = 0; k < bytes; k++) if ((alpha[i * bytes + k] = data[i * step + own + k]) !== 255) clear = true;
  }
  return { ...done, image: await pack(color, space, colors, bytes), mask: clear ? await pack(alpha, "/DeviceGray", 1, bytes) : undefined };
}

// ---- JPEG -------------------------------------------------------------

function fromJpeg(b: Uint8Array): Picture {
  const u16 = (at: number) => (b[at] << 8) | b[at + 1];
  let dpi: [number, number] = [72, 72];
  let turn = 1;
  let adobe = false;
  for (let at = 2; at + 4 <= b.length; ) {
    if (b[at] !== 0xff) throw new Error(BAD);
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const size = u16(at + 2);
    const body = at + 4;
    const starts = (text: string) => [...text].every((c, i) => b[body + i] === c.charCodeAt(0));
    if (marker === 0xe0 && starts("JFIF\0")) {
      const [unit, x, y] = [b[body + 7], u16(body + 8), u16(body + 10)];
      if (unit === 1 && x && y) dpi = [x, y];
      if (unit === 2 && x && y) dpi = [Math.round(x * 2.54), Math.round(y * 2.54)];
    } else if (marker === 0xe1 && starts("Exif\0\0")) turn = orientation(b.subarray(body + 6, at + 2 + size));
    else if (marker === 0xee && starts("Adobe")) adobe = true;
    else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const [bits, h, w, n] = [b[body], u16(body + 1), u16(body + 3), b[body + 5]];
      if (marker > 0xc2 || bits !== 8 || ![1, 3, 4].includes(n)) throw new Error("This kind of JPEG can't go into a PDF. Save it as a normal JPEG or a PNG first.");
      if (!w || !h) throw new Error(BAD);
      const space = n === 1 ? "/DeviceGray" : n === 3 ? "/DeviceRGB" : "/DeviceCMYK";
      // Adobe's programs write CMYK upside down.
      const dict = `/ColorSpace ${space} /BitsPerComponent 8 /Filter /DCTDecode${n === 4 && adobe ? " /Decode [1 0 1 0 1 0 1 0]" : ""}`;
      return { width: w, height: h, dpi, turn, image: { dict, data: b } };
    } else if (marker === 0xd9 || marker === 0xda) break;
    at += 2 + size;
  }
  throw new Error(BAD);
}

/** The orientation in a JPEG's Exif data; 1 when there's none. */
function orientation(tiff: Uint8Array): number {
  if (tiff.length < 14) return 1;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const little = tiff[0] === 0x49;
  const start = view.getUint32(4, little);
  if (start + 2 > tiff.length) return 1;
  const count = view.getUint16(start, little);
  for (let i = 0; i < count; i++) {
    const at = start + 2 + i * 12;
    if (at + 12 > tiff.length) break;
    if (view.getUint16(at, little) !== 0x0112) continue;
    const value = view.getUint16(at + 8, little);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}

// ---- PDF --------------------------------------------------------------

/** Where the picture's corners go on a page of W by H, for each Exif orientation. */
function placed(turn: number, W: number, H: number): number[] {
  switch (turn) {
    case 2: return [-W, 0, 0, H, W, 0];
    case 3: return [-W, 0, 0, -H, W, H];
    case 4: return [W, 0, 0, -H, 0, H];
    case 5: return [0, -H, -W, 0, W, H];
    case 6: return [0, -H, W, 0, 0, H];
    case 7: return [0, H, W, 0, 0, 0];
    case 8: return [0, H, -W, 0, W, 0];
    default: return [W, 0, 0, H, 0, 0];
  }
}

const picture = async (bytes: Uint8Array): Promise<Picture> => {
  if (isPng(bytes)) return fromPng(bytes);
  if (isJpeg(bytes)) return fromJpeg(bytes);
  throw new Error(BAD);
};

/** A picture's size, from its header alone. */
export function imageSize(bytes: Uint8Array): ImageInfo {
  const { width, height } = isPng(bytes) ? readPng(bytes) : isJpeg(bytes) ? fromJpeg(bytes) : { width: 0, height: 0 };
  if (!width) throw new Error(BAD);
  return { width, height };
}

/**
 * The picture as a PDF. `upright` turns a photo the way its camera meant it, as browsers show
 * it; TeX doesn't, so an image already in a document is left as TeX shows it.
 */
export async function imagePdf(bytes: Uint8Array, upright: boolean): Promise<Uint8Array> {
  const p = await picture(bytes);
  const turn = upright ? p.turn : 1;
  const size = (pixels: number, dpi: number) => (pixels * 72) / dpi;
  let [W, H] = [size(p.width, p.dpi[0]), size(p.height, p.dpi[1])];
  if (turn >= 5) [W, H] = [H, W];
  const num = (n: number) => String(Number(n.toFixed(4)));

  const text = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const put = (data: string | Uint8Array) => {
    const chunk = typeof data === "string" ? text.encode(data) : data;
    chunks.push(chunk);
    length += chunk.length;
  };
  const object = (dict: string, data?: Uint8Array) => {
    offsets.push(length);
    put(`${offsets.length} 0 obj\n<< ${dict}${data ? ` /Length ${data.length}` : ""} >>\n`);
    if (data) {
      put("stream\n");
      put(data);
      put("\nendstream\n");
    }
    put("endobj\n");
  };
  put("%PDF-1.5\n%");
  put(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const shape = `/Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height}`;
  object("/Type /Catalog /Pages 2 0 R");
  object("/Type /Pages /Kids [3 0 R] /Count 1");
  object(`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(W)} ${num(H)}] /Contents 4 0 R /Resources << /XObject << /Im 5 0 R >> >>`);
  object("", text.encode(`q ${placed(turn, W, H).map(num).join(" ")} cm /Im Do Q`));
  object(`${shape} ${p.image.dict}${p.mask ? " /SMask 6 0 R" : ""}`, p.image.data);
  if (p.mask) object(`${shape} ${p.mask.dict}`, p.mask.data);
  const table = length;
  put(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  put(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
