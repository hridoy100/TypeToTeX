import { describe, expect, it } from "vitest";
import { ago, nextWait, present } from "./collab.svelte";

describe("presence", () => {
  const now = "Mon, 21 Dec 2026 12:10:00 GMT";
  const at = (login: string, time: string) => ({ login, file: null, at: `2026-12-21T${time}Z` });
  it("shows others who checked in recently, by GitHub's clock", () => {
    const peers = [at("Me", "12:09:50"), at("ann", "12:08:00"), at("bob", "11:00:00")];
    expect(present(peers, now, "me").map((p) => p.login)).toEqual(["ann"]);
  });
});

describe("background sync", () => {
  it("runs more often with company, less in the background, and backs off", () => {
    expect(nextWait(1, false, 0)).toBe(30_000);
    expect(nextWait(0, false, 0)).toBe(60_000);
    expect(nextWait(1, true, 0)).toBe(120_000);
    expect(nextWait(1, false, 2)).toBe(120_000);
    expect(nextWait(0, false, 50)).toBe(600_000);
  });
  it("says how long ago", () => {
    const t = Date.parse("2026-12-21T12:00:00Z");
    expect(ago("2026-12-21T11:59:40Z", t)).toBe("just now");
    expect(ago("2026-12-21T11:15:00Z", t)).toBe("45 min ago");
    expect(ago("2026-12-21T09:00:00Z", t)).toBe("3 h ago");
  });
});
