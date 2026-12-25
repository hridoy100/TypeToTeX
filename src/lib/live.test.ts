import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { LiveOutcome, LiveRequest } from "./api";

const asked: LiveRequest[] = [];
let answer: (r: LiveRequest) => Partial<LiveOutcome> | Promise<Partial<LiveOutcome>>;
vi.mock("./api", () => ({
  api: {
    livePreview: async (r: LiveRequest) => {
      asked.push(r);
      return { shown: true, held: false, stopped: false, pdf: "live/1/main.pdf", slices: [], unsettled: false, log: "", dir: "", engine: "pdflatex", durationMs: 1, ...(await answer(r)) };
    },
    liveStop: async () => {},
    readBinary: async () => new Uint8Array([1]),
    liveProblems: async () => [],
    syncToPdf: async () => null,
    saveSettings: async () => {},
  },
}));
const { app } = await import("./store.svelte");
const { live } = await import("./live.svelte");

beforeEach(() => {
  vi.useFakeTimers();
  asked.length = 0;
  answer = () => ({});
  app.project = { root: "/p", name: "p", tree: [], config: { mainFile: "main.tex", engine: null } };
  app.mainFile = app.active = "main.tex";
  app.buffers = { "main.tex": { text: "typed", saved: "saved" } };
  app.settings.livePreview = true;
});
afterEach(() => vi.useRealTimers());

const start = async () => {
  live.restart();
  await vi.advanceTimersByTimeAsync(500);
  asked.length = 0;
};

test("asks with unsaved text, and not at all when it's off", async () => {
  await start();
  live.typed();
  await vi.advanceTimersByTimeAsync(500);
  expect(asked.map((r) => [r.texts["main.tex"], r.settle])).toEqual([["typed", false]]);
  app.settings.livePreview = false;
  live.typed();
  await vi.advanceTimersByTimeAsync(5000);
  expect(asked.length).toBe(1);
});

test("one preview at a time while typing, then one that settles things", async () => {
  await start();
  answer = async (r) => {
    await new Promise((ok) => setTimeout(ok, 300));
    return r.settle ? {} : { held: true };
  };
  for (let i = 0; i < 10; i++) {
    live.typed();
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(asked.length).toBeLessThanOrEqual(4);
  expect(live.waiting).toBe(true);
  await vi.advanceTimersByTimeAsync(5000);
  expect(asked.filter((r) => r.settle).length).toBe(1);
  expect(live.waiting).toBe(false);
});

test("typing doesn't wait for a run that only settles things", async () => {
  await start();
  answer = (r) => (r.settle ? new Promise(() => {}) : {});
  live.refresh();
  await vi.advanceTimersByTimeAsync(200);
  live.typed();
  await vi.advanceTimersByTimeAsync(200);
  expect(asked.map((r) => r.settle)).toEqual([true, false]);
});

test("references that never settle don't keep it running", async () => {
  await start();
  answer = () => ({ unsettled: true });
  live.typed();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked.length).toBe(4);
});
