import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { imagePdf, imageSize } from "./imagePdf";

const bytes = (...parts: Array<number[] | Uint8Array | string>) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : [...p])));
const u32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const chunk = (name: string, body: Uint8Array | number[]) => bytes(u32(body.length), name, body, [0, 0, 0, 0]);
const png = (w: number, h: number, bits: number, type: number, raw: number[], extra: Uint8Array[] = [], interlaced = 0) =>
  bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], chunk("IHDR", [...u32(w), ...u32(h), bits, type, 0, 0, interlaced]), ...extra, chunk("IDAT", deflateSync(new Uint8Array(raw))), chunk("IEND", []));

const latin = (b: Uint8Array) => Buffer.from(b).toString("latin1");
/** Checks the PDF's own index, and gives its objects. */
function objects(pdf: Uint8Array): Array<{ dict: string; data: Uint8Array }> {
  const text = latin(pdf);
  const table = Number(/startxref\n(\d+)/.exec(text)![1]);
  expect(text.slice(table, table + 4)).toBe("xref");
  return [...text.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map((m, i) => {
    const at = Number(m[1]);
    expect(text.slice(at).startsWith(`${i + 1} 0 obj\n`)).toBe(true);
    const dict = text.slice(at, text.indexOf(">>\n", at) + 2);
    const size = Number(/\/Length (\d+)/.exec(dict)?.[1] ?? 0);
    const from = text.indexOf("stream\n", at) + 7;
    return { dict, data: size ? pdf.slice(from, from + size) : new Uint8Array() };
  });
}
/** Rows of a stream filtered with "none", "sub", "up" or "paeth". */
function rows(data: Uint8Array, width: number, step: number): number[][] {
  const raw = inflateSync(data);
  const out: number[][] = [];
  for (let at = 0; at < raw.length; at += width + 1) {
    const kind = raw[at];
    const row: number[] = [];
    for (let x = 0; x < width; x++) {
      const [a, b, c] = [row[x - step] ?? 0, out.at(-1)?.[x] ?? 0, out.at(-1)?.[x - step] ?? 0];
      const p = a + b - c;
      const near = [a, b, c].sort((m, n) => Math.abs(p - m) - Math.abs(p - n) || [a, b, c].indexOf(m) - [a, b, c].indexOf(n))[0];
      row.push((raw[at + 1 + x] + [0, a, b, 0, near][kind]) & 255);
    }
    out.push(row);
  }
  return out;
}

describe("PNG", () => {
  it("goes in as it is when a PDF can hold it", async () => {
    const file = png(2, 1, 8, 2, [0, 1, 2, 3, 4, 5, 6], [chunk("pHYs", [...u32(11811), ...u32(11811), 1])]);
    const o = objects(await imagePdf(file, false));
    expect(o[2].dict).toContain("/MediaBox [0 0 0.48 0.24]"); // 300 dots an inch
    expect(o[4].dict).toMatch(/DeviceRGB.*\/Predictor 15 \/Colors 3/);
    expect([...inflateSync(o[4].data)]).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(o).toHaveLength(5);
    expect(imageSize(file)).toEqual({ width: 2, height: 1 });
  });
  it("keeps transparency exactly", async () => {
    // Two rows, the second filtered with "up"; one pixel is half clear.
    const o = objects(await imagePdf(png(2, 2, 8, 6, [0, 10, 20, 30, 255, 40, 50, 60, 128, 2, 1, 1, 1, 0, 1, 1, 1, 127]), false));
    expect(o[4].dict).toContain("/SMask 6 0 R");
    expect(rows(o[4].data, 6, 3)).toEqual([[10, 20, 30, 40, 50, 60], [11, 21, 31, 41, 51, 61]]);
    expect(rows(o[5].data, 2, 1)).toEqual([[255, 128], [255, 255]]);
  });
  it("needs no mask when nothing is see-through", async () => {
    expect(objects(await imagePdf(png(1, 1, 8, 4, [0, 7, 255]), false))).toHaveLength(5);
  });
  it("reads palettes, small samples and interlacing", async () => {
    const colors = chunk("PLTE", [1, 2, 3, 4, 5, 6]);
    const o = objects(await imagePdf(png(3, 1, 1, 3, [0, 0b10100000], [colors, chunk("tRNS", [0])]), false));
    expect(o[4].dict).toContain("/Indexed /DeviceRGB 1 <010203040506>");
    expect(rows(o[4].data, 3, 1)).toEqual([[1, 0, 1]]);
    expect(rows(o[5].data, 3, 1)).toEqual([[255, 0, 255]]);
    // 3x3 grey, Adam7: passes 1, 4 (x=2), 5 (y=2), 6 (x=1) and 7 (y=1) hold pixels.
    const i = objects(await imagePdf(png(3, 3, 8, 0, [0, 1, 0, 3, 0, 7, 9, 0, 2, 0, 8, 0, 4, 5, 6], [], 1), false));
    expect(rows(i[4].data, 3, 1)).toEqual([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
  });
  it("says so when a file is damaged", async () => {
    await expect(imagePdf(png(5, 5, 8, 2, [0, 1]), false)).rejects.toThrow(/damaged/);
    await expect(imagePdf(bytes("GIF89a"), false)).rejects.toThrow(/damaged/);
  });
});

describe("JPEG", () => {
  const exif = [0xff, 0xe1, 0, 34, ...bytes("Exif\0\0", "MM", [0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0])];
  const sof = (n: number, kind = 0xc0) => [0xff, kind, 0, 8 + n * 3, 8, 0, 20, 0, 40, n, ...Array(n * 3).fill(0)];
  const jpeg = (...parts: number[][]) => bytes([0xff, 0xd8], ...parts, [0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
  it("goes in byte for byte", async () => {
    const file = jpeg([0xff, 0xe0, 0, 16, ...bytes("JFIF\0"), 1, 1, 1, 0, 144, 0, 144, 0, 0], sof(3, 0xc2));
    const o = objects(await imagePdf(file, false));
    expect(o[4].data).toEqual(file);
    expect(o[4].dict).toContain("/DCTDecode");
    expect(o[2].dict).toContain("[0 0 20 10]");
  });
  it("turns a sideways photo only when asked", async () => {
    const file = jpeg(exif, sof(1));
    expect(objects(await imagePdf(file, false))[2].dict).toContain("[0 0 40 20]");
    const o = objects(await imagePdf(file, true));
    expect(o[2].dict).toContain("[0 0 20 40]");
    expect(latin(o[3].data)).toBe("q 0 -40 20 0 0 40 cm /Im Do Q");
  });
  it("reads Adobe's CMYK the right way round, and refuses what a PDF can't hold", async () => {
    expect(objects(await imagePdf(jpeg([0xff, 0xee, 0, 14, ...bytes("Adobe"), 0, 100, 0, 0, 0, 0, 2], sof(4)), false))[4].dict).toContain("/Decode [1 0");
    await expect(imagePdf(jpeg(sof(3, 0xc3)), false)).rejects.toThrow(/kind of JPEG/);
  });
});
