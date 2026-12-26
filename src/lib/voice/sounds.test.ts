import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import list from "./heart.json";
import { loadSounds, pieces, tokens, type Sounds } from "./sounds";

let sounds: Sounds;
beforeAll(async () => {
  // The package brings the same files that the voice downloads.
  sounds = await loadSounds(async (name) => {
    const b = await readFile(new URL(`../../../node_modules/misaki-js/data/${name}`, import.meta.url));
    expect(b.length).toBe(list.files.find((f) => f.file === name)!.size);
    return new Uint8Array(b).buffer;
  });
});

describe("sounds for Heart", () => {
  it("knows words, and names no dictionary has", () => {
    expect(sounds("Hello, world!")).toBe("həlˈO, wˈɜɹld!");
    expect(sounds("Written in LaTeX with TypeToTeX.")).toBe("ɹˈɪtn ɪn lˈA tˈɛk wɪð tˈIp tə tˈɛk.");
  });
  it("says short forms and the keys of sources in full", () => {
    expect(sounds("ours vs. theirs")).toBe(sounds("ours versus theirs"));
    expect(sounds("cf. Smith")).toBe(sounds("compare Smith"));
    expect(sounds("see vaswani2017.")).toBe(sounds("see vaswani 2017."));
    expect(sounds("BERT")).toBe("bˈɜɹt");
  });
  it("takes words apart that it would guess wrongly", () => {
    expect(sounds("No pretraining")).toBe(sounds("No pre-training"));
    expect(sounds("backslash usepackage booktabs")).toBe(sounds("backslash use package booktabs"));
  });
  it("tells the variable a from the article", () => {
    expect(sounds("a plus b")).toBe("ˈA plˈʌs bˈi");
    expect(sounds("a dog")).toBe("ɐ dˈɔɡ");
  });
  it("cuts long text at a pause, and loses nothing", () => {
    const long = `${"wˈʌn tˈu θɹˈi, ".repeat(30)}fˈɔɹ.`;
    const cut = pieces(long);
    expect(cut.length).toBeGreaterThan(2);
    expect(cut.join(" ")).toBe(long);
    for (const p of cut.slice(0, -1)) expect(p).toMatch(/,$/);
    const plain = pieces("wˈʌn ".repeat(200));
    expect(Math.max(...plain.map((p) => p.length))).toBeLessThan(330);
    expect(pieces("ʃˈɔɹt.")).toEqual(["ʃˈɔɹt."]);
  });
  it("leaves out what the model doesn't know", () => expect(tokens("a?b", { a: 43, b: 44 })).toEqual([0, 43, 44, 0]));
});
