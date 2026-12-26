import { describe, expect, it } from "vitest";
import type { EngineInfo } from "../api";
import { BUILTIN_MODELS, chosen, suggested } from "./builtin.svelte";

const info = (memory: number, ...ready: string[]): EngineInfo => ({ available: true, memory, models: BUILTIN_MODELS.map((m) => ({ id: m.id, ready: ready.includes(m.id), stored: 0, downloading: false })), own: [] });

describe("choosing a built-in model", () => {
  it("suggests one that fits the computer's memory", () => {
    expect([4, 8, 16, 18, 32].map((gb) => suggested(gb).name)).toEqual(["Qwen3.5 2B", "Qwen3.5 4B", "Qwen3.5 9B", "Qwen3.5 9B", "Gemma 4 12B"]);
    expect(suggested(2).name).toBe("Qwen3.5 2B");
  });
  it("uses the one the user chose, downloaded or not", () => {
    expect(chosen(info(8, "qwen3.5-4b"), "gemma-4-e2b").id).toBe("gemma-4-e2b");
  });
  it("prefers a downloaded one over a better one that isn't there", () => {
    expect(chosen(info(16, "gemma-4-e2b"), "").id).toBe("gemma-4-e2b");
    expect(chosen(info(16, "gemma-4-e2b", "qwen3.5-9b"), "").id).toBe("qwen3.5-9b");
    expect(chosen(info(16), "").id).toBe("qwen3.5-9b");
    expect(chosen(info(8), "no-longer-there").id).toBe("qwen3.5-4b");
  });
  it("uses the user's own file, of any size", () => {
    const own = { id: "file:1", name: "Big-70B", path: "/m/Big-70B.gguf", size: 4e10, sees: false, there: true };
    expect(chosen({ ...info(16, "qwen3.5-9b"), own: [own] }, "file:1")).toMatchObject({ name: "Big-70B", file: own });
    // Taken off the list since.
    expect(chosen(info(16, "qwen3.5-9b"), "file:1").id).toBe("qwen3.5-9b");
  });
});
