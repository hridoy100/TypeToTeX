import { describe, expect, it } from "vitest";
import { PROJECTS } from "./testdata/project-cases";
import { readProject } from "./map";
import { Search } from "./search";

// The search alone: does what a model gets to see hold the answer? No model needed.
describe.each(PROJECTS)("$id", (project) => {
  const search = new Search(readProject(project.files, project.main));
  const asked = project.questions.filter((q) => q.from.length);
  const results = asked.map((q) => {
    const given = search.gather(q.q);
    const places = q.from.map((f) => given.findIndex((p) => `${p.name}\n${p.text}`.includes(f)));
    return { q: q.q, places, found: places.every((i) => i >= 0), names: given.map((p) => p.name.slice(0, 28)) };
  });
  it("finds the place that holds the answer", () => {
    const missed = results.filter((r) => !r.found);
    if (process.env.SHOW) console.log(project.id, `${asked.length - missed.length}/${asked.length} found,`, results.filter((r) => r.places.includes(0)).length, "first,", (results.reduce((n, r) => n + r.names.length, 0) / results.length).toFixed(1), "places on average", missed);
    // Every place in the questions exists: a typo here would look like a bad search.
    for (const q of asked) for (const f of q.from) expect(search.map.passages.some((p) => `${p.name}\n${p.text}`.includes(f)), f).toBe(true);
    expect(missed.length).toBeLessThanOrEqual(Math.floor(asked.length * 0.1));
  });
});
