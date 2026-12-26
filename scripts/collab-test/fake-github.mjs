// A small in-memory stand-in for the parts of GitHub's REST API that TypeToTeX uses,
// so collaboration can be tested without an account or the network. A token
// "token-ann" signs in as "ann".
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const hash = (kind, data) => createHash("sha1").update(`${kind} ${data.length}\0`).update(data).digest("hex");
const EMPTY = { tree: new Map() };

export class FakeGitHub {
  /** options.org: whether the owner is an organization (which has read-only access). */
  constructor({ owner = "ann", repo = "paper", org = false, users = ["ann", "bob", "cat"] } = {}) {
    Object.assign(this, { owner, repo, org, users });
    this.blobs = new Map();
    this.trees = new Map(); // sha -> Map(path -> blob sha)
    this.commits = new Map(); // sha -> { tree, parents, message, date, author }
    this.refs = new Map(); // "refs/heads/main" -> commit sha
    this.people = new Map([[org ? "ann" : owner, "admin"]]);
    this.invites = [];
    this.issues = [];
    this.comments = [];
    this.nextId = 1;
    this.log = [];
    this.offline = false;
    /** Runs once just before the next branch update, to imitate a co-author getting in first. */
    this.beforePush = null;
    this.commit("main", "ann", { "README.md": "paper\n" }, "Initial commit");
  }

  blob(data) {
    const sha = hash("blob", data);
    this.blobs.set(sha, data);
    return sha;
  }
  tree(files) {
    const sha = hash("tree", Buffer.from(JSON.stringify([...files].sort())));
    this.trees.set(sha, files);
    return sha;
  }
  makeCommit(tree, parents, message, author) {
    const date = new Date().toISOString().replace(/\.\d+/, "");
    const sha = hash("commit", Buffer.from(JSON.stringify([tree, parents, message, author, date, this.nextId++])));
    this.commits.set(sha, { tree, parents, message, author, date });
    return sha;
  }
  files(branch = "main") {
    const head = this.refs.get(`refs/heads/${branch}`) ?? (this.commits.has(branch) ? branch : undefined);
    return head ? this.trees.get(this.commits.get(head).tree) : EMPTY.tree;
  }
  read(path, branch) {
    const sha = this.files(branch).get(path);
    return sha && this.blobs.get(sha).toString();
  }
  /** Commit straight to a branch, as someone using plain Git would. null deletes. */
  commit(branch, author, changes, message = "Edit") {
    const files = new Map(this.files(branch));
    for (const [p, text] of Object.entries(changes)) text === null ? files.delete(p) : files.set(p, this.blob(Buffer.from(text)));
    const ref = `refs/heads/${branch}`;
    const parent = this.refs.get(ref);
    this.refs.set(ref, this.makeCommit(this.tree(files), parent ? [parent] : [], message, author));
  }

  permissions(login) {
    const level = this.people.get(login);
    return { admin: level === "admin", push: level === "admin" || level === "push", pull: !!level };
  }
  repoJson(login) {
    return {
      name: this.repo, full_name: `${this.owner}/${this.repo}`, private: true, default_branch: "main", html_url: `https://github.com/${this.owner}/${this.repo}`,
      owner: { login: this.owner, type: this.org ? "Organization" : "User" }, permissions: this.permissions(login),
    };
  }

  handle(method, url, body, me) {
    const path = url.pathname;
    const q = url.searchParams;
    const page = (items) => [200, items.slice(((+q.get("page") || 1) - 1) * 100, (+q.get("page") || 1) * 100)];
    const invite = (i) => ({ id: i.id, invitee: { login: i.login }, inviter: { login: "ann" }, permissions: i.level === "push" ? "write" : "read", repository: { full_name: `${this.owner}/${this.repo}` } });
    if (!me) return [401, { message: "Bad credentials" }];
    if (path === "/user") return [200, { login: me }];
    if (path.startsWith("/users/")) return this.users.includes(path.slice(7)) ? [200, { login: path.slice(7) }] : [404, { message: "Not Found" }];
    if (path === "/user/repos") return page(this.people.has(me) ? [this.repoJson(me)] : []);
    if (path === "/user/repository_invitations") return page(this.invites.filter((i) => i.login === me).map(invite));
    let m = path.match(/^\/user\/repository_invitations\/(\d+)$/);
    if (m && method === "PATCH") {
      const i = this.invites.find((x) => x.id === +m[1] && x.login === me);
      if (!i) return [404, { message: "Not Found" }];
      this.invites = this.invites.filter((x) => x !== i);
      this.people.set(me, i.level);
      return [204];
    }
    const base = `/repos/${this.owner}/${this.repo}`;
    if (path !== base && !path.startsWith(base + "/")) return [404, { message: "Not Found" }];
    const can = this.permissions(me);
    if (!can.pull) return [404, { message: "Not Found" }];
    const rest = decodeURIComponent(path.slice(base.length));
    const route = (want, pattern) => method === want && (m = rest.match(pattern));
    const needs = (level) => (can[level] ? null : [403, { message: `Must have ${level} rights to Repository.` }]);
    const issueJson = (i) => ({ number: i.number, body: i.body, title: i.title, state: i.state, user: { login: i.author }, created_at: i.created, updated_at: i.updated, html_url: `https://github.com/${this.owner}/${this.repo}/issues/${i.number}` });
    const commentJson = (c) => ({ id: c.id, body: c.body, user: { login: c.author }, created_at: c.at, updated_at: c.at, issue_url: `http://x${base}/issues/${c.issue}` });
    const since = (key) => (x) => !q.get("since") || x[key] >= q.get("since");
    const time = () => new Date().toISOString().replace(/\.\d+/, "");

    if (method === "GET" && rest === "") return [200, this.repoJson(me)];
    // --- Git data ---
    if (route("GET", /^\/git\/ref\/(.+)$/)) {
      const sha = this.refs.get(`refs/${m[1]}`);
      return sha ? [200, { ref: `refs/${m[1]}`, object: { sha } }] : [404, { message: "Not Found" }];
    }
    if (route("GET", /^\/git\/matching-refs\/(.+)$/)) return [200, [...this.refs].filter(([r]) => r.startsWith(`refs/${m[1]}`)).map(([ref, sha]) => ({ ref, object: { sha } }))];
    if (route("GET", /^\/git\/commits\/(\w+)$/)) {
      const c = this.commits.get(m[1]);
      return c ? [200, { sha: m[1], message: c.message, tree: { sha: c.tree }, committer: { date: c.date } }] : [404, { message: "Not Found" }];
    }
    if (route("GET", /^\/git\/trees\/(\w+)$/)) return [200, { tree: [...this.trees.get(m[1])].map(([p, sha]) => ({ path: p, sha, type: "blob" })), truncated: false }];
    if (route("GET", /^\/git\/blobs\/(\w+)$/)) return this.blobs.has(m[1]) ? [200, { content: this.blobs.get(m[1]).toString("base64").replace(/.{60}/g, "$&\n") }] : [404, { message: "Not Found" }];
    if (rest.startsWith("/git/") && method !== "GET") {
      const no = needs("push");
      if (no) return no;
    }
    if (route("POST", /^\/git\/blobs$/)) return [201, { sha: this.blob(Buffer.from(body.content, "base64")) }];
    if (route("POST", /^\/git\/trees$/)) {
      const files = new Map(body.base_tree ? this.trees.get(body.base_tree) : []);
      for (const e of body.tree) {
        if (e.sha === null && !files.has(e.path)) return [422, { message: "GitRPC::BadObjectState" }];
        e.sha === null ? files.delete(e.path) : files.set(e.path, e.sha);
      }
      return [201, { sha: this.tree(files) }];
    }
    if (route("POST", /^\/git\/commits$/)) return this.trees.has(body.tree) ? [201, { sha: this.makeCommit(body.tree, body.parents, body.message, me) }] : [422, { message: "Tree SHA does not exist" }];
    if (route("POST", /^\/git\/refs$/)) {
      if (!/^refs\/.+\/.+/.test(body.ref) || this.refs.has(body.ref)) return [422, { message: "Reference already exists" }];
      this.refs.set(body.ref, body.sha);
      return [201, {}];
    }
    if (route("PATCH", /^\/git\/refs\/(.+)$/)) {
      const ref = `refs/${m[1]}`;
      if (ref.startsWith("refs/heads/") && this.beforePush) {
        const first = this.beforePush;
        this.beforePush = null;
        first();
      }
      if (!this.refs.has(ref)) return [422, { message: "Reference does not exist" }];
      if (!body.force && !this.commits.get(body.sha).parents.includes(this.refs.get(ref))) return [422, { message: "Update is not a fast forward" }];
      this.refs.set(ref, body.sha);
      return [200, {}];
    }
    if (route("DELETE", /^\/git\/refs\/(.+)$/)) return this.refs.delete(`refs/${m[1]}`) ? [204] : [422, { message: "Reference does not exist" }];
    if (route("GET", /^\/commits$/)) {
      const list = [];
      for (let sha = this.refs.get(`refs/heads/${q.get("sha")}`) ?? q.get("sha"); sha; ) {
        const c = this.commits.get(sha);
        const parent = c.parents[0];
        const at = (x) => (x ? this.trees.get(this.commits.get(x).tree).get(q.get("path")) : undefined);
        if (!q.get("path") || at(sha) !== at(parent)) list.push({ sha, commit: { message: c.message, author: { name: c.author, date: c.date } }, author: { login: c.author }, parents: c.parents.map((p) => ({ sha: p })) });
        sha = parent;
      }
      const size = +q.get("per_page") || 30;
      return [200, list.slice(((+q.get("page") || 1) - 1) * size, (+q.get("page") || 1) * size)];
    }
    // --- Single files ---
    if ((m = rest.match(/^\/contents\/(.+)$/))) {
      const branch = method === "GET" ? q.get("ref") : body.branch;
      const sha = this.files(branch).get(m[1]);
      if (method === "GET") return sha ? [200, { sha, content: this.blobs.get(sha).toString("base64") }] : [404, { message: "Not Found" }];
      const no = needs("push");
      if (no) return no;
      if (sha !== body.sha) return [409, { message: `${m[1]} does not match` }];
      this.commit(branch, me, { [m[1]]: Buffer.from(body.content, "base64").toString() }, body.message);
      return [201, { commit: { sha: this.refs.get(`refs/heads/${branch}`) } }];
    }
    // --- People ---
    if (route("GET", /^\/collaborators$/)) return needs("push") ?? page([...this.people].map(([login]) => ({ login, permissions: this.permissions(login) })));
    if (route("GET", /^\/invitations$/)) return needs("admin") ?? page(this.invites.map(invite));
    if (route("PUT", /^\/collaborators\/(.+)$/)) {
      const no = needs("admin");
      if (no) return no;
      if (body?.permission && !this.org) return [422, { message: "permission is only valid on organization-owned repositories" }];
      const level = body?.permission ?? "push";
      if (this.people.has(m[1])) return this.people.set(m[1], level), [204];
      this.invites = [...this.invites.filter((i) => i.login !== m[1]), { id: this.nextId++, login: m[1], level }];
      return [201, {}];
    }
    if (route("DELETE", /^\/collaborators\/(.+)$/)) return needs("admin") ?? (this.people.delete(m[1]), [204]);
    if (route("DELETE", /^\/invitations\/(\d+)$/)) return needs("admin") ?? ((this.invites = this.invites.filter((i) => i.id !== +m[1])), [204]);
    // --- Issues ---
    const byUpdate = (a, b) => (a.updated_at < b.updated_at ? -1 : 1);
    if (route("GET", /^\/issues$/)) return page(this.issues.filter(since("updated")).map(issueJson).sort(byUpdate));
    if (route("GET", /^\/issues\/comments$/)) return page(this.comments.filter(since("at")).map(commentJson).sort(byUpdate));
    if (route("POST", /^\/issues$/)) {
      const t = time();
      const issue = { number: this.issues.length + 1, title: body.title, body: body.body, author: me, state: "open", created: t, updated: t };
      this.issues.push(issue);
      return [201, issueJson(issue)];
    }
    if (route("POST", /^\/issues\/(\d+)\/comments$/)) {
      const c = { id: this.nextId++, issue: +m[1], body: body.body, author: me, at: time() };
      this.comments.push(c);
      this.issues[+m[1] - 1].updated = c.at;
      return [201, commentJson(c)];
    }
    if (route("PATCH", /^\/issues\/(\d+)$/)) {
      const issue = this.issues[+m[1] - 1];
      if (!can.push && issue.author !== me) return [403, { message: "Must have admin rights to Repository." }];
      Object.assign(issue, { state: body.state, updated: time() });
      return [200, issueJson(issue)];
    }
    return [404, { message: `No such route: ${method} ${path}` }];
  }

  listen() {
    this.server = createServer((req, res) => {
      const parts = [];
      req.on("data", (d) => parts.push(d));
      req.on("end", () => {
        if (this.offline) return req.socket.destroy();
        const url = new URL(req.url, "http://x");
        const text = Buffer.concat(parts).toString();
        const me = req.headers.authorization?.match(/^Bearer token-(\w+)$/)?.[1];
        const [status, body] = this.handle(req.method, url, text ? JSON.parse(text) : null, me);
        this.log.push(`${me} ${req.method} ${url.pathname} ${status}`);
        res.writeHead(status, { "content-type": "application/json" });
        res.end(body === undefined ? undefined : JSON.stringify(body));
      });
    });
    return new Promise((ok) => this.server.listen(0, "127.0.0.1", () => ok((this.url = `http://127.0.0.1:${this.server.address().port}`))));
  }
  close() {
    this.server.close();
    this.server.closeAllConnections();
  }
}
