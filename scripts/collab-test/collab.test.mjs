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
  await ann.collab("announce", { file: "main.tex", live: null });
  await bob.collab("announce", { file: null, live: null });
  await ann.collab("announce", { file: "refs.bib", live: null });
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

/** What a person's app hears from the others', to wait for. */
function listen(p) {
  const heard = (p.heard = []);
  const waiting = [];
  p.onEvent = (event, payload) => {
    if (event !== "together") return;
    heard.push(payload);
    for (const w of [...waiting]) if (w.test(payload)) w.done(payload);
  };
  return (test) => heard.find(test) ?? new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`not heard; only ${JSON.stringify(heard)}`)), 20_000);
    waiting.push({ test, done: (x) => { clearTimeout(timer); done(x); } });
  });
}
const live = async (p) => (await p.collab("peers")).peers.map((x) => x.live);

test("apps find each other through GitHub and talk directly", async (t) => {
  const { ann, bob } = await shared(t);
  const [annHears, bobHears] = [listen(ann), listen(bob)];
  const [a, b] = await Promise.all([ann.call("together_start"), bob.call("together_start")]);
  await ann.collab("announce", { file: "main.tex", live: a });
  await ann.call("together_meet", { people: await live(ann) });
  await bob.collab("announce", { file: null, live: b });
  await bob.call("together_meet", { people: await live(bob) });
  // Whoever calls first is turned away until the other has looked at GitHub again.
  await ann.call("together_meet", { people: await live(ann) });
  await Promise.all([annHears((e) => e.kind === "up" && e.id === b.id), bobHears((e) => e.kind === "up" && e.id === a.id)]);

  const long = "é".repeat(140_000);
  await ann.call("together_send", { to: null, data: "one" });
  await ann.call("together_send", { to: b.id, data: long });
  assert.equal((await bobHears((e) => e.kind === "message" && e.data.length > 9)).data, long);
  await bob.call("together_send", { to: a.id, data: "two" });
  assert.equal((await annHears((e) => e.kind === "message")).data, "two");
  await bob.call("together_stop");
  await annHears((e) => e.kind === "down");
});

test("strangers can't connect", async (t) => {
  const { ann, bob } = await shared(t);
  const annHears = listen(ann);
  listen(bob);
  const [a, b] = await Promise.all([ann.call("together_start"), bob.call("together_start")]);
  // Whichever of them would call, the one who isn't known yet is turned away, and noticed.
  await bob.call("together_meet", { people: [a] });
  await annHears((e) => e.kind === "unknown" && e.id === b.id);
  await ann.call("together_send", { to: null, data: "hello?" });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(bob.heard.filter((e) => e.kind !== "unknown").length, 0);
});

/** What the interface passes to a sync for a file that is edited live. */
const together = (known, live, more = {}) => ({ together: { files: { "main.tex": { known, wait: false, follow: false, merge: false, live, ...more } }, authors: ["bob", "not a name\nX: y"] } });

test("versions known from live editing aren't merged again, and histories travel with them", async (t) => {
  const { github, ann, bob } = await shared(t);
  const base = (await ann.collab("bases"))["main.tex"];
  assert.equal(await ann.collab("base_text", { path: "main.tex" }), PAPER);
  const both = PAPER.replace("Light bends.", "Light bends a lot.");
  await ann.edit("main.tex", () => both);
  await bob.edit("main.tex", () => both.replace("a lot", "a lot, always"));
  // Bob leaves the file to ann, who syncs for both.
  assert.deepEqual((await bob.call("github_sync", together([base], null, { wait: true }))).uploaded, []);
  const report = await ann.call("github_sync", together([base], { id: "x", state: "S1", text: both }));
  assert.deepEqual(report.uploaded, ["main.tex"]);
  const commit = github.commits.get(github.refs.get("refs/heads/main"));
  assert.match(commit.message, /\n\nCo-authored-by: bob <bob@users\.noreply\.github\.com>$/);
  const blob = (await ann.collab("bases"))["main.tex"];
  assert.deepEqual(await bob.collab("live_states"), { "main.tex": [{ id: "x", blob, state: "S1" }] });
  // Bob knows that version: his newer text goes up as it is, although the same line differs.
  const next = await bob.call("github_sync", together([base, blob], { id: "x", state: "S2", text: both.replace("a lot", "a lot, always") }));
  assert.deepEqual([next.uploaded, next.merged, next.conflicts], [["main.tex"], [], []]);
  assert.match(github.read("main.tex"), /a lot, always/);
});

test("versions from outside live editing are handed over step by step", async (t) => {
  const { github, ann } = await shared(t);
  const base = (await ann.collab("bases"))["main.tex"];
  github.commit("main", "cat", { "main.tex": PAPER + "one\n" });
  github.commit("main", "cat", { "notes.md": "x" });
  github.commit("main", "cat", { "main.tex": PAPER + "one\ntwo\n" });
  const live = { id: "x", state: "S", text: PAPER };
  const { unsettled, downloaded } = await ann.call("github_sync", together([base], live));
  assert.deepEqual(downloaded, ["notes.md"]);
  assert.deepEqual(unsettled.map((u) => u.text), [PAPER + "one\n", PAPER + "one\ntwo\n"]);
  assert.equal(unsettled[0].base, base);
  assert.equal(unsettled[1].base, unsettled[0].blob);
  assert.equal(await ann.read("main.tex"), PAPER);
  // Live editing couldn't use them: an ordinary sync does.
  assert.deepEqual((await ann.call("github_sync", together([base], live, { merge: true }))).downloaded, ["main.tex"]);
});

test("someone who only views follows along without copies of their own", async (t) => {
  const { github, ann, bob } = await shared(t, { role: "view" });
  await bob.sync();
  await bob.edit("main.tex", () => PAPER.replace("bends", "ben"));
  await ann.edit("main.tex", () => PAPER.replace("bends", "bent"));
  await ann.sync();
  const r = await bob.call("github_sync", together([], null, { follow: true }));
  assert.deepEqual([r.downloaded, r.setAside], [["main.tex"], []]);
  assert.equal(await bob.read("main.tex"), github.read("main.tex"));
});

const CHANGES = ".typetotex/changes.json";
const suggestion = (id, author) => ({ id, author, kind: "insert", at: 1, from: 0, to: 1, line: 1, quote: "x", text: "", before: "", after: "", n: 0 });
const book = (marks, settled = []) => JSON.stringify({ files: { "main.tex": marks }, settled });

test("suggested changes from two people combine, and decisions reach everyone", async (t) => {
  const { github, ann, bob } = await shared(t);
  await ann.call("write_file", { path: CHANGES, contents: book([suggestion("a", "ann")]) });
  await ann.sync();
  await bob.call("write_file", { path: CHANGES, contents: book([suggestion("b", "bob")]) });
  assert.deepEqual((await bob.sync()).conflicts, []);
  await ann.sync();
  const ids = async (p) => JSON.parse(await p.read(CHANGES)).files["main.tex"].map((m) => m.id).sort();
  assert.deepEqual([await ids(ann), await ids(bob)], [["a", "b"], ["a", "b"]]);
  // Ann decides on one while bob adds another.
  await ann.call("write_file", { path: CHANGES, contents: book([suggestion("b", "bob")], ["a"]) });
  await ann.sync();
  await bob.call("write_file", { path: CHANGES, contents: book([suggestion("a", "ann"), suggestion("b", "bob"), suggestion("c", "bob")]) });
  await bob.sync();
  await ann.sync();
  assert.deepEqual([await ids(ann), await ids(bob)], [["b", "c"], ["b", "c"]]);
  assert.deepEqual(JSON.parse(github.read(CHANGES)).settled, ["a"]);
});

test("history: who changed what, and a way back", async (t) => {
  const { ann, bob } = await shared(t);
  await bob.edit("main.tex", (s) => s.replace("Light", "White light"));
  await bob.sync();
  await ann.sync();
  const [last, first] = await ann.collab("history", { page: 1 });
  assert.deepEqual([last.title, last.people, last.parent], ["Update main.tex", ["bob"], first.sha]);
  const [change, ...others] = await ann.collab("version_changes", { sha: last.sha, parent: last.parent });
  assert.deepEqual([change.path, others], ["main.tex", []]);
  assert.equal(await ann.collab("blob_text", { id: change.before }), PAPER);
  assert.match(await ann.collab("blob_text", { id: change.after }), /White light/);
  assert.deepEqual(await ann.collab("since_version", { sha: last.sha }), []);
  // Files added here since then count too, before they are synced.
  await ann.call("write_file", { path: "new.tex", contents: "new" });
  const since = await ann.collab("since_version", { sha: first.sha });
  assert.deepEqual(since.map((d) => [d.path, !!d.before, !!d.after]), [["main.tex", true, true], ["new.tex", false, true]]);
  await ann.collab("restore_file", { path: "main.tex", id: since[0].before });
  assert.equal(await ann.read("main.tex"), PAPER);
  await assert.rejects(ann.collab("restore_file", { path: ".git/config", id: since[0].before }), /doesn't sync/);
});
