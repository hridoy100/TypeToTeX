// Several people working on one project, through the real backend and a stand-in GitHub.
//   cargo build --manifest-path src-tauri/Cargo.toml && node --test scripts/collab-test/*.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeGitHub } from "./fake-github.mjs";
import { Person } from "./helper.mjs";

const PAPER = "\\documentclass{article}\n\\begin{document}\nLight bends.\n\nWe measured it.\n\n\\end{document}\n";

/** ann shares her paper; bob accepts, with the given role. */
async function shared(t, { org = false, role = "edit" } = {}) {
  const github = new FakeGitHub({ org, owner: org ? "lab" : "ann" });
  await github.listen();
  const ann = new Person("ann", github);
  const bob = new Person("bob", github);
  t.after(() => [ann, bob, github].forEach((x) => x.close()));
  await ann.project("paper", { "main.tex": PAPER, "main.aux": "junk" });
  await ann.call("github_link", { owner: github.owner, repo: "paper", branch: "main" });
  await ann.sync();
  await ann.collab("invite", { login: "@bob", role });
  const [invitation] = await bob.collab("invitations");
  assert.equal(invitation.fullName, `${github.owner}/paper`);
  await bob.collab("accept_invitation", { id: invitation.id });
  const path = await bob.collab("join", { parent: bob.home, owner: github.owner, repo: "paper", branch: "main" });
  await bob.call("open_project", { path });
  return { github, ann, bob };
}
const link = async (p) => (await p.call("github_status")).link;

test("edits travel both ways and are combined", async (t) => {
  const { github, ann, bob } = await shared(t);
  assert.equal(await bob.read("main.tex"), PAPER);
  assert.equal(github.read("main.aux"), undefined);

  await ann.edit("main.tex", (s) => s.replace("Light bends.", "Light bends in glass."));
  await bob.edit("main.tex", (s) => s.replace("We measured it.", "We measured it twice."));
  await ann.sync();
  assert.deepEqual((await bob.sync()).merged, ["main.tex"]);
  await ann.sync();
  const text = await ann.read("main.tex");
  assert.match(text, /in glass\.\n\nWe measured it twice\./);
  assert.equal(await bob.read("main.tex"), text);
  assert.equal(github.read("main.tex"), text);

  // With nothing new, a sync is one small request and no commit.
  await bob.sync();
  const [before, commits] = [github.log.length, github.commits.size];
  await bob.sync();
  assert.deepEqual(github.log.slice(before), ["bob GET /repos/ann/paper/git/ref/heads/main 200"]);
  assert.equal(github.commits.size, commits);
});

test("the same line changed twice waits for a choice", async (t) => {
  const { github, ann, bob } = await shared(t);
  await ann.edit("main.tex", (s) => s.replace("Light bends.", "Light slows."));
  await bob.edit("main.tex", (s) => s.replace("Light bends.", "Light turns."));
  await ann.sync();
  assert.deepEqual((await bob.sync()).conflicts, ["main.tex"]);
  assert.match(await bob.read("main.tex"), /Light turns/);
  assert.match(github.read("main.tex"), /Light slows/);

  const d = await bob.collab("conflict", { path: "main.tex" });
  const text = d.chunks.map((c) => (c.kind === "same" ? c.text : c.mine + c.theirs)).join("");
  await bob.collab("resolve_conflict", { path: d.path, mineId: d.mineId, theirsId: d.theirsId, choice: { keep: "text", text } });
  await bob.sync();
  await ann.sync();
  assert.match(await ann.read("main.tex"), /Light turns\.\nLight slows\./);
});

test("a co-author pushing during the sync is taken in", async (t) => {
  const { github, ann } = await shared(t);
  await ann.edit("main.tex", (s) => s.replace("Light", "Blue light"));
  github.beforePush = () => github.commit("main", "bob", { "refs.bib": "@book{a}\n" });
  await ann.sync();
  assert.match(github.read("main.tex"), /Blue light/);
  assert.equal(await ann.read("refs.bib"), "@book{a}\n");
});

test("a save never overwrites a version it didn't start from", async (t) => {
  const { ann } = await shared(t);
  assert.equal(await ann.call("save_file", { path: "main.tex", expected: "something older", contents: "x" }), false);
  assert.equal(await ann.read("main.tex"), PAPER);
});

for (const org of [false, true]) {
  test(`a commenter can comment but not change files (${org ? "organization" : "personal"} repository)`, async (t) => {
    const { github, ann, bob } = await shared(t, { org, role: "comment" });
    assert.equal((await link(bob)).role, "comment");
    await bob.edit("main.tex", (s) => s.replace("Light", "Dark"));
    const commits = github.commits.size;
    await bob.sync();
    assert.equal(github.commits.size, commits);

    const anchor = { path: "main.tex", line: 3, quote: "Light bends.", before: "", after: "" };
    await bob.collab("comment", { anchor, body: "Which light?" });
    const [thread] = await ann.collab("comments", { full: true });
    assert.deepEqual([thread.author, thread.body, thread.anchor], ["bob", "Which light?", anchor]);
    await ann.collab("reply", { number: thread.number, body: "White." });
    await ann.collab("set_resolved", { number: thread.number, resolved: true });
    const [seen] = await bob.collab("comments", {});
    assert.equal(seen.resolved, true);
    assert.deepEqual(Object.values(seen.replies).map((r) => `${r.author}: ${r.body}`), ["ann: White."]);
    // Asking again brings nothing twice, and works from the saved copy.
    assert.deepEqual(await bob.collab("comments", {}), await bob.collab("saved_comments"));
  });
}

test("changing a role takes effect at the next sync", async (t) => {
  const { github, ann, bob } = await shared(t);
  await ann.collab("set_role", { login: "bob", role: "view" });
  await bob.edit("main.tex", (s) => s.replace("Light", "Dark"));
  await bob.sync();
  assert.equal((await link(bob)).role, "view");
  assert.match(github.read("main.tex"), /Light/);
  await assert.rejects(bob.collab("comment", { anchor: { path: "main.tex", line: 1, quote: "x" }, body: "hi" }), /view-only/);
  await assert.rejects(bob.collab("set_role", { login: "bob", role: "edit" }), /owner or an admin/);

  await ann.collab("set_role", { login: "bob", role: "edit" });
  await bob.sync();
  assert.match(github.read("main.tex"), /Dark/);
});

test("losing access leaves the files here alone", async (t) => {
  const { ann, bob } = await shared(t);
  await ann.collab("remove_person", { login: "bob", invitation: null });
  await assert.rejects(bob.sync(), /can't be found|no longer have access|use it/);
  assert.equal(await bob.read("main.tex"), PAPER);
  assert.deepEqual((await ann.collab("team")).people.map((p) => p.login), ["ann"]);
});

test("people see who else is here", async (t) => {
  const { github, ann, bob } = await shared(t);
  await ann.collab("announce", { file: "main.tex" });
  await bob.collab("announce", { file: null });
  await ann.collab("announce", { file: "refs.bib" });
  const { peers, now } = await bob.collab("peers");
  assert.deepEqual(peers.map((p) => [p.login, p.file]), [["ann", "refs.bib"], ["bob", null]]);
  assert.ok(Math.abs(Date.parse(now) - Date.parse(peers[0].at)) < 10_000);
  await ann.collab("leave");
  assert.deepEqual((await bob.collab("peers")).peers.map((p) => p.login), ["bob"]);
  // None of this shows up in the project's history.
  assert.equal([...github.refs.keys()].filter((r) => r.startsWith("refs/heads/")).length, 1);
});

test("invitations: unknown names are refused, pending ones can be cancelled", async (t) => {
  const { ann } = await shared(t);
  await assert.rejects(ann.collab("invite", { login: "nobody", role: "edit" }), /no GitHub user/);
  await assert.rejects(ann.collab("invite", { login: "a/../b", role: "edit" }), /username/);
  await ann.collab("invite", { login: "cat", role: "comment" });
  const cat = (await ann.collab("team")).people.find((p) => p.login === "cat");
  assert.equal(cat.role, "comment");
  await ann.collab("remove_person", { login: "cat", invitation: cat.invitation });
  assert.ok(!(await ann.collab("team")).people.some((p) => p.login === "cat"));
});

test("offline, a sync fails without touching anything", async (t) => {
  const { github, ann } = await shared(t);
  github.offline = true;
  await ann.edit("main.tex", (s) => s + "% more\n");
  await assert.rejects(ann.sync());
  github.offline = false;
  await ann.sync();
  assert.match(github.read("main.tex"), /% more/);
});
