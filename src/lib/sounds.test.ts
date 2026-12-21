import { describe, expect, it } from "vitest";
import { keySound, recordingPicker, WordCounter } from "./sounds";

const key = (k: string, mods: Partial<KeyboardEvent> = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...mods }) as KeyboardEvent;

describe("keySound", () => {
  it("gives typed keys a sound and leaves shortcuts and arrows silent", () => {
    expect(keySound(key("a"))).toBe("key");
    expect(keySound(key(" "))).toBe("space");
    expect(keySound(key("Enter"))).toBe("enter");
    expect(keySound(key("Backspace"))).toBe("delete");
    expect(keySound(key("s", { ctrlKey: true }))).toBeNull();
    expect(keySound(key("ArrowLeft"))).toBeNull();
    expect(keySound(key("Shift"))).toBeNull();
  });
});

describe("WordCounter", () => {
  it("counts a word when it ends and reports each milestone once", () => {
    const c = new WordCounter(3);
    const type = (text: string) => [...text].map((ch) => c.key(key(ch === "\n" ? "Enter" : ch))).filter((x) => x !== null);
    expect(type("one two  ")).toEqual([]);
    expect(c.words).toBe(2);
    expect(type("three\nfour five six ")).toEqual([3, 6]);
    expect(type("\\section{Intro} ")).toEqual([]); // "section" and "Intro" are words 7 and 8
    expect(c.words).toBe(8);
  });
});

import { DEFAULT_KEYBOARD, KEYBOARDS, keyboardById } from "./keyboards";

describe("keyboards", () => {
  it.each(["leopold", "rainy75"])("ships every recording for %s", (id) => {
    const profile = keyboardById(id);
    if (!("samples" in profile)) throw new Error(`Missing recorded keyboard ${id}`);
    const assets = import.meta.glob("/public/sounds/typing/*/*.wav", { query: "?url" });
    const keys = Array.from({ length: profile.samples }, (_, i) => `key-${i + 1}`);
    for (const file of [...keys, "space", "enter", "backspace"]) {
      expect(assets).toHaveProperty([`/public/sounds/typing/${id}/${file}.wav`]);
    }
  });

  it("varies repeated keys and uses the dedicated recordings for other keys", () => {
    const pick = recordingPicker();
    const first = pick("key", 2);
    expect(pick("key", 2)).not.toBe(first);
    expect(pick("key", 2)).toBe(first);
    expect(pick("space", 2)).toBe("space");
    expect(pick("enter", 2)).toBe("enter");
    expect(pick("delete", 2)).toBe("backspace");
  });

  it("have unique ids, and unknown ids fall back to the default", () => {
    expect(new Set(KEYBOARDS.map((k) => k.id)).size).toBe(KEYBOARDS.length);
    expect(keyboardById("nope").id).toBe(DEFAULT_KEYBOARD);
    expect(keyboardById("typewriter").name).toBe("Typewriter");
  });
});
