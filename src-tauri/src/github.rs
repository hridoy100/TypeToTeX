//! Talking to GitHub: signing in (device flow, or a pasted token), listing and
//! creating repositories, and the branch operations that sync needs, all over
//! the REST API so users don't need git installed.

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use reqwest::blocking::{Client, RequestBuilder, Response};
use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use crate::error::{Error, Result};
use crate::sync::{Change, LiveState, Remote};

const API: &str = "https://api.github.com";

/// Development builds can talk to a stand-in GitHub, for trying collaboration
/// end to end. Release builds only ever send the token to GitHub.
fn api_base() -> String {
    #[cfg(debug_assertions)]
    if let Ok(url) = std::env::var("TYPETOTEX_GITHUB_API") {
        return url;
    }
    API.into()
}

/// OAuth app used for "Sign in with GitHub". Set at build time; without it the
/// app offers token sign-in only.
/// Client ID of the TypeToTeX OAuth App (device flow). It is public, not a secret.
/// A build can point at another app with TYPETOTEX_GITHUB_CLIENT_ID.
const DEFAULT_CLIENT_ID: &str = "Ov23liv8LFrYIwQILCrv";

pub fn client_id() -> Option<&'static str> {
    let id = option_env!("TYPETOTEX_GITHUB_CLIENT_ID").map(str::trim).filter(|id| !id.is_empty());
    Some(id.unwrap_or(DEFAULT_CLIENT_ID))
}

fn http() -> Client {
    Client::builder()
        .user_agent("TypeToTeX")
        .timeout(Duration::from_secs(60))
        .build()
        .expect("HTTP client")
}

/// The saved sign-in, in the app's config folder (readable only by the user).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub token: String,
    pub login: String,
}

pub fn account_file(config_dir: &Path) -> PathBuf {
    config_dir.join("github.json")
}

pub fn load_account(file: &Path) -> Option<Account> {
    serde_json::from_str(&fs::read_to_string(file).ok()?).ok()
}

pub fn save_account(file: &Path, account: &Account) -> Result<()> {
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(file, serde_json::to_string(account)?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(file, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

pub fn forget_account(file: &Path) -> Result<()> {
    if file.exists() {
        fs::remove_file(file)?;
    }
    Ok(())
}

// ---------- Sign in ----------

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCode {
    #[serde(alias = "device_code")]
    pub device_code: String,
    #[serde(alias = "user_code")]
    pub user_code: String,
    #[serde(alias = "verification_uri")]
    pub verification_uri: String,
    pub interval: u64,
    #[serde(alias = "expires_in")]
    pub expires_in: u64,
}

/// Step 1 of "Sign in with GitHub": get a code for the user to enter on github.com.
pub fn start_device_flow() -> Result<DeviceCode> {
    let client_id = client_id().ok_or_else(|| Error::GitHub("Sign-in with GitHub isn't set up in this build. Use a token instead.".into()))?;
    let res = http()
        .post("https://github.com/login/device/code")
        .header("Accept", "application/json")
        .form(&[("client_id", client_id), ("scope", "repo")])
        .send()?;
    if !res.status().is_success() {
        return Err(Error::GitHub(format!("GitHub refused the sign-in request ({}).", res.status())));
    }
    Ok(res.json()?)
}

/// Step 2: wait until the user has approved the code, then return their token.
pub fn finish_device_flow(device_code: &str, interval: u64, expires_in: u64) -> Result<String> {
    let client_id = client_id().ok_or_else(|| Error::GitHub("Sign-in with GitHub isn't set up in this build.".into()))?;
    let mut wait = interval.max(5);
    let deadline = std::time::Instant::now() + Duration::from_secs(expires_in.max(60));
    while std::time::Instant::now() < deadline {
        std::thread::sleep(Duration::from_secs(wait));
        let v: Value = http()
            .post("https://github.com/login/oauth/access_token")
            .header("Accept", "application/json")
            .form(&[
                ("client_id", client_id),
                ("device_code", device_code),
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ])
            .send()?
            .json()?;
        if let Some(token) = v["access_token"].as_str() {
            return Ok(token.to_string());
        }
        match v["error"].as_str() {
            Some("authorization_pending") => {}
            Some("slow_down") => wait += 5,
            Some("expired_token") => break,
            Some("access_denied") => return Err(Error::GitHub("Sign-in was cancelled on GitHub.".into())),
            Some(other) => return Err(Error::GitHub(format!("GitHub sign-in failed: {other}"))),
            None => return Err(Error::GitHub("GitHub sign-in failed.".into())),
        }
    }
    Err(Error::GitHub("The sign-in code expired. Try again.".into()))
}

// ---------- API ----------

pub struct Api {
    base: String,
    token: String,
    http: Client,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub owner: String,
    pub name: String,
    pub full_name: String,
    pub private: bool,
    pub default_branch: String,
    pub html_url: String,
    /// False for repositories shared read-only.
    pub can_push: bool,
}

fn repo_info(v: &Value) -> RepoInfo {
    RepoInfo {
        owner: v["owner"]["login"].as_str().unwrap_or_default().into(),
        name: v["name"].as_str().unwrap_or_default().into(),
        full_name: v["full_name"].as_str().unwrap_or_default().into(),
        private: v["private"].as_bool().unwrap_or(false),
        default_branch: v["default_branch"].as_str().unwrap_or("main").into(),
        html_url: v["html_url"].as_str().unwrap_or_default().into(),
        can_push: v["permissions"]["push"].as_bool().unwrap_or(true),
    }
}

impl Api {
    pub fn new(token: impl Into<String>) -> Self {
        Self { base: api_base(), token: token.into(), http: http() }
    }

    fn req(&self, method: reqwest::Method, path: &str) -> RequestBuilder {
        let req = self
            .http
            .request(method, format!("{}{path}", self.base))
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28");
        if self.token.is_empty() { req } else { req.bearer_auth(&self.token) }
    }

    fn check(res: Response) -> Result<Response> {
        let status = res.status();
        if status.is_success() {
            return Ok(res);
        }
        let body: Value = res.json().unwrap_or(Value::Null);
        let detail = body["message"].as_str().unwrap_or("").to_string();
        Err(Error::GitHub(match status {
            StatusCode::UNAUTHORIZED => "Your GitHub sign-in has expired. Sign in again.".into(),
            StatusCode::TOO_MANY_REQUESTS => "GitHub's rate limit was reached. Try again in a few minutes.".into(),
            StatusCode::GONE => "Issues are turned off for this repository. Turn them on in its settings on GitHub to use comments.".into(),
            StatusCode::FORBIDDEN if detail.contains("rate limit") => "GitHub's rate limit was reached. Try again in a few minutes.".into(),
            StatusCode::FORBIDDEN | StatusCode::NOT_FOUND => {
                format!("GitHub says: {detail}. Check that the repository exists and your account can use it.")
            }
            _ => format!("GitHub returned {status}: {detail}"),
        }))
    }

    pub fn get(&self, path: &str) -> Result<Value> {
        Ok(self.get_dated(path)?.0)
    }

    /// Also returns the reply's date by GitHub's clock.
    pub fn get_dated(&self, path: &str) -> Result<(Value, Option<String>)> {
        let res = Self::check(self.req(reqwest::Method::GET, path).send()?)?;
        let date = res.headers().get("date").and_then(|d| d.to_str().ok()).map(String::from);
        Ok((res.json()?, date))
    }

    /// Every item of a list that comes in pages of 100. `path` must have a query.
    pub fn pages(&self, path: &str, max: usize) -> Result<Vec<Value>> {
        Ok(self.pages_dated(path, max)?.0)
    }

    /// Also returns the date of the first page.
    pub fn pages_dated(&self, path: &str, max: usize) -> Result<(Vec<Value>, Option<String>)> {
        let (mut all, mut first) = (Vec::new(), None);
        for page in 1..=max {
            let (v, date) = self.get_dated(&format!("{path}&page={page}"))?;
            first = first.or(date);
            let items = v.as_array().cloned().unwrap_or_default();
            let n = items.len();
            all.extend(items);
            if n < 100 {
                break;
            }
        }
        Ok((all, first))
    }

    /// A change whose answer doesn't matter (and may be empty).
    pub fn write(&self, method: reqwest::Method, path: &str, body: Option<Value>) -> Result<()> {
        let req = self.req(method, path);
        Self::check(match body {
            Some(b) => req.json(&b),
            None => req,
        }
        .send()?)?;
        Ok(())
    }

    pub fn exists(&self, path: &str) -> Result<bool> {
        let res = self.req(reqwest::Method::GET, path).send()?;
        if res.status() == StatusCode::NOT_FOUND {
            return Ok(false);
        }
        Self::check(res).map(|_| true)
    }

    /// One file on a branch, with its blob id; None if it isn't there.
    pub fn content(&self, repo: &str, path: &str, branch: &str) -> Result<Option<(Vec<u8>, String)>> {
        let res = self.req(reqwest::Method::GET, &format!("{repo}/contents/{}", encode_path(path))).query(&[("ref", branch)]).send()?;
        if res.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        let v: Value = Self::check(res)?.json()?;
        Ok(Some((decode(&v["content"])?, v["sha"].as_str().unwrap_or_default().into())))
    }

    /// Commit one file. `sha` is the version it replaces; PushRace means that was out of date.
    pub fn put_content(&self, repo: &str, path: &str, branch: &str, content: &[u8], sha: Option<&str>, message: &str) -> Result<()> {
        let mut body = json!({ "message": message, "content": B64.encode(content), "branch": branch });
        if let Some(sha) = sha {
            body["sha"] = sha.into();
        }
        let res = self.req(reqwest::Method::PUT, &format!("{repo}/contents/{}", encode_path(path))).json(&body).send()?;
        if res.status() == StatusCode::CONFLICT {
            return Err(Error::PushRace);
        }
        Self::check(res).map(|_| ())
    }

    /// Point an existing ref at a commit, whatever it was before. False if there is no such ref.
    pub fn move_ref(&self, path: &str, sha: &str) -> Result<bool> {
        let res = self.req(reqwest::Method::PATCH, path).json(&json!({ "sha": sha, "force": true })).send()?;
        if matches!(res.status(), StatusCode::NOT_FOUND | StatusCode::UNPROCESSABLE_ENTITY) {
            return Ok(false);
        }
        Self::check(res).map(|_| true)
    }

    pub fn send(&self, method: reqwest::Method, path: &str, body: Value) -> Result<Value> {
        Ok(Self::check(self.req(method, path).json(&body).send()?)?.json()?)
    }

    pub fn login(&self) -> Result<String> {
        Ok(self.get("/user")?["login"].as_str().unwrap_or_default().to_string())
    }

    /// Repositories the user can open, most recently updated first.
    pub fn repos(&self) -> Result<Vec<RepoInfo>> {
        let items = self.pages("/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member", 5)?;
        Ok(items.iter().map(repo_info).collect())
    }

    /// A new repository in the user's account, with a first commit so it has a branch.
    pub fn create_repo(&self, name: &str, private: bool) -> Result<RepoInfo> {
        let v = self.send(
            reqwest::Method::POST,
            "/user/repos",
            json!({ "name": name, "private": private, "auto_init": true, "description": "LaTeX project synced with TypeToTeX" }),
        )?;
        Ok(repo_info(&v))
    }

    pub fn branch(&self, owner: &str, repo: &str, branch: &str) -> GitHubBranch<'_> {
        GitHubBranch { api: self, base: format!("/repos/{owner}/{repo}"), branch: branch.to_string() }
    }
}

/// One branch of one repository, as a sync remote.
pub struct GitHubBranch<'a> {
    api: &'a Api,
    base: String,
    branch: String,
}

/// Editing histories live in a file of a commit that a hidden ref points to. Each
/// one replaces the last, so the repository doesn't grow with them.
const LIVE_REF: &str = "typetotex/live";
/// How many versions of each file to keep histories for.
const LIVE_KEPT: usize = 3;
type LiveStates = BTreeMap<String, Vec<LiveState>>;
static LIVE: Mutex<Option<(String, LiveStates)>> = Mutex::new(None);

impl GitHubBranch<'_> {
    /// The editing histories behind recent versions of files, newest first.
    pub fn live_states(&self) -> Result<LiveStates> {
        let res = self.api.req(reqwest::Method::GET, &self.path(&format!("/git/ref/{LIVE_REF}"))).send()?;
        if matches!(res.status(), StatusCode::NOT_FOUND | StatusCode::CONFLICT) {
            return Ok(BTreeMap::new());
        }
        let v: Value = Api::check(res)?.json()?;
        let sha = v["object"]["sha"].as_str().unwrap_or_default().to_string();
        if let Some((seen, states)) = &*LIVE.lock().unwrap() {
            if *seen == sha {
                return Ok(states.clone());
            }
        }
        let files = self.files(&sha)?;
        let states: LiveStates = match files.get("live.json") {
            Some(id) => serde_json::from_slice(&self.blob(id)?).unwrap_or_default(),
            None => BTreeMap::new(),
        };
        *LIVE.lock().unwrap() = Some((sha, states.clone()));
        Ok(states)
    }

    fn path(&self, rest: &str) -> String {
        format!("{}{rest}", self.base)
    }

    /// The branch's commits, newest first, 50 to a page from 1.
    pub fn history(&self, page: u32) -> Result<Vec<Version>> {
        let page = page.to_string();
        let res = self.api.req(reqwest::Method::GET, &self.path("/commits")).query(&[("sha", self.branch.as_str()), ("per_page", "50"), ("page", page.as_str())]).send()?;
        let commits: Value = Api::check(res)?.json()?;
        let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
        Ok(commits.as_array().into_iter().flatten().map(|c| {
            let message = text(&c["commit"]["message"]);
            let mut people = vec![c["author"]["login"].as_str().map(String::from).unwrap_or_else(|| text(&c["commit"]["author"]["name"]))];
            for name in message.lines().filter_map(|l| l.strip_prefix("Co-authored-by: ")?.split(" <").next()) {
                if !people.iter().any(|p| p.eq_ignore_ascii_case(name)) {
                    people.push(name.into());
                }
            }
            Version {
                sha: text(&c["sha"]),
                parent: c["parents"][0]["sha"].as_str().map(String::from),
                title: message.lines().next().unwrap_or_default().into(),
                people,
                at: text(&c["commit"]["author"]["date"]),
            }
        }).collect())
    }
}

/// A version of the project: a commit.
#[derive(Debug, Serialize)]
pub struct Version {
    pub sha: String,
    pub parent: Option<String>,
    pub title: String,
    /// Everyone who has edits in it.
    pub people: Vec<String>,
    pub at: String,
}

impl Remote for GitHubBranch<'_> {
    fn head(&self) -> Result<Option<String>> {
        let res = self.api.req(reqwest::Method::GET, &self.path(&format!("/git/ref/heads/{}", self.branch))).send()?;
        // 404: no such branch yet. 409: the repository has no commits at all.
        if matches!(res.status(), StatusCode::NOT_FOUND | StatusCode::CONFLICT) {
            return Ok(None);
        }
        let v: Value = Api::check(res)?.json()?;
        Ok(v["object"]["sha"].as_str().map(String::from))
    }

    fn files(&self, commit: &str) -> Result<BTreeMap<String, String>> {
        let c = self.api.get(&self.path(&format!("/git/commits/{commit}")))?;
        let tree = c["tree"]["sha"].as_str().unwrap_or_default();
        let t = self.api.get(&self.path(&format!("/git/trees/{tree}?recursive=1")))?;
        if t["truncated"].as_bool().unwrap_or(false) {
            return Err(Error::GitHub("This repository is too large to sync file by file.".into()));
        }
        Ok(t["tree"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|e| e["type"] == "blob")
            .filter_map(|e| Some((e["path"].as_str()?.to_string(), e["sha"].as_str()?.to_string())))
            .collect())
    }

    fn blob(&self, id: &str) -> Result<Vec<u8>> {
        let v = self.api.get(&self.path(&format!("/git/blobs/{id}")))?;
        decode(&v["content"])
    }

    fn versions(&self, head: &str, path: &str, known: &[String]) -> Result<Vec<(String, Vec<u8>)>> {
        let res = self.api.req(reqwest::Method::GET, &self.path("/commits")).query(&[("sha", head), ("path", path), ("per_page", "12")]).send()?;
        let commits: Value = Api::check(res)?.json()?;
        let mut versions: Vec<(String, Vec<u8>)> = Vec::new();
        for commit in commits.as_array().into_iter().flatten().filter_map(|c| c["sha"].as_str()) {
            let Some((bytes, id)) = self.api.content(&self.base, path, commit)? else { break };
            let done = known.contains(&id);
            if versions.last().is_none_or(|(last, _)| *last != id) {
                versions.push((id, bytes));
            }
            if done {
                versions.reverse();
                return Ok(versions);
            }
        }
        Ok(Vec::new())
    }

    fn publish(&self, states: Vec<(String, LiveState)>) -> Result<()> {
        let mut all = self.live_states()?;
        for (path, state) in states {
            let kept = all.entry(path).or_default();
            kept.retain(|s| s.blob != state.blob);
            kept.insert(0, state);
            kept.truncate(LIVE_KEPT);
        }
        let content = serde_json::to_vec(&all)?;
        let send = |path: &str, body: Value| self.api.send(reqwest::Method::POST, &self.path(path), body);
        let blob = send("/git/blobs", json!({ "content": B64.encode(content), "encoding": "base64" }))?;
        let tree = send("/git/trees", json!({ "tree": [{ "path": "live.json", "mode": "100644", "type": "blob", "sha": blob["sha"] }] }))?;
        let commit = send("/git/commits", json!({ "message": "TypeToTeX live editing", "tree": tree["sha"], "parents": [] }))?;
        let sha = commit["sha"].as_str().unwrap_or_default();
        if !self.api.move_ref(&self.path(&format!("/git/refs/{LIVE_REF}")), sha)? {
            send("/git/refs", json!({ "ref": format!("refs/{LIVE_REF}"), "sha": sha }))?;
        }
        *LIVE.lock().unwrap() = Some((sha.into(), all));
        Ok(())
    }

    fn commit(&self, parent: Option<&str>, mut changes: Vec<Change>, message: &str) -> Result<String> {
        let mut parent = parent.map(String::from);
        if parent.is_none() {
            // An empty repository has no tree to build on, and the Git Data API
            // refuses to work in one. The contents API can make the first commit.
            if let Some(i) = changes.iter().position(|c| c.content.is_some()) {
                let first = changes.remove(i);
                let v = self.api.send(
                    reqwest::Method::PUT,
                    &self.path(&format!("/contents/{}", encode_path(&first.path))),
                    json!({ "message": message, "content": B64.encode(first.content.unwrap()), "branch": self.branch }),
                )?;
                parent = v["commit"]["sha"].as_str().map(String::from);
                if changes.is_empty() {
                    return parent.ok_or_else(|| Error::GitHub("GitHub didn't return the new commit.".into()));
                }
            }
        }
        let parent_tree = match &parent {
            Some(p) => self.api.get(&self.path(&format!("/git/commits/{p}")))?["tree"]["sha"].as_str().map(String::from),
            None => None,
        };
        let mut entries = Vec::new();
        for c in changes {
            let sha = match c.content {
                Some(bytes) => {
                    let blob = self.api.send(
                        reqwest::Method::POST,
                        &self.path("/git/blobs"),
                        json!({ "content": B64.encode(bytes), "encoding": "base64" }),
                    )?;
                    Value::from(blob["sha"].as_str().unwrap_or_default())
                }
                None => Value::Null, // delete
            };
            entries.push(json!({ "path": c.path, "mode": "100644", "type": "blob", "sha": sha }));
        }
        let mut tree_body = json!({ "tree": entries });
        if let Some(t) = &parent_tree {
            tree_body["base_tree"] = Value::from(t.as_str());
        }
        let tree = self.api.send(reqwest::Method::POST, &self.path("/git/trees"), tree_body)?;
        let commit = self.api.send(
            reqwest::Method::POST,
            &self.path("/git/commits"),
            json!({ "message": message, "tree": tree["sha"], "parents": parent.iter().collect::<Vec<_>>() }),
        )?;
        let sha = commit["sha"].as_str().unwrap_or_default().to_string();
        let moved = if parent.is_some() {
            self.api.req(reqwest::Method::PATCH, &self.path(&format!("/git/refs/heads/{}", self.branch))).json(&json!({ "sha": sha })).send()?
        } else {
            self.api.req(reqwest::Method::POST, &self.path("/git/refs")).json(&json!({ "ref": format!("refs/heads/{}", self.branch), "sha": sha })).send()?
        };
        if moved.status() == StatusCode::UNPROCESSABLE_ENTITY {
            return Err(Error::PushRace);
        }
        Api::check(moved)?;
        Ok(sha)
    }
}

/// GitHub sends file contents as base64 broken into lines.
fn decode(content: &Value) -> Result<Vec<u8>> {
    let text: String = content.as_str().unwrap_or_default().chars().filter(|c| !c.is_whitespace()).collect();
    B64.decode(text).map_err(|e| Error::GitHub(format!("Couldn't read a file from GitHub: {e}")))
}

fn encode_path(p: &str) -> String {
    p.split('/')
        .map(|seg| {
            seg.bytes()
                .map(|b| match b {
                    b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
                    _ => format!("%{b:02X}"),
                })
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_paths_for_urls() {
        assert_eq!(encode_path("chapters/intro (GitHub).tex"), "chapters/intro%20%28GitHub%29.tex");
    }

    /// Reads a real public branch. Needs the network: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn reads_a_public_branch() {
        let api = Api::new("");
        let branch = api.branch("hridoy100", "TypeToTeX", "main");
        let head = branch.head().unwrap().expect("main has commits");
        let files = branch.files(&head).unwrap();
        let license = files.get("LICENSE").expect("LICENSE is in the repo");
        let text = String::from_utf8(branch.blob(license).unwrap()).unwrap();
        assert!(text.contains("PolyForm Noncommercial"));
        assert_eq!(&crate::sync::blob_id(text.as_bytes()), license);
        assert!(api.branch("hridoy100", "TypeToTeX", "no-such-branch").head().unwrap().is_none());
    }

    #[test]
    fn saved_account_is_private() {
        let dir = tempfile::tempdir().unwrap();
        let file = account_file(dir.path());
        save_account(&file, &Account { token: "t".into(), login: "me".into() }).unwrap();
        assert_eq!(load_account(&file).unwrap().login, "me");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        forget_account(&file).unwrap();
        assert!(load_account(&file).is_none());
    }
}
