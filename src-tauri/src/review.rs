//! Review comments on ranges of text, kept as GitHub issues in the project's repository.
//!
//! One thread is one issue: replies are issue comments, and resolving closes it.
//! Issues need only read access, so someone who can't change the files can still
//! comment, and GitHub emails people about replies. A hidden marker in the issue's
//! body says which text it belongs to. A copy is kept in `.typetotex/review.json`
//! to show comments offline and to ask GitHub only for what changed.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::sync::Mutex;

use crate::error::{Error, Result};
use crate::github::Api;
use crate::sync::Link;
use crate::workspace::Workspace;

const CACHE_FILE: &str = ".typetotex/review.json";
const MARK_OPEN: &str = "<!-- typetotex-review ";
const MARK_CLOSE: &str = " -->";
const MAX_PAGES: usize = 30;

/// One request at a time, so a refresh never overwrites a comment just posted.
static BUSY: Mutex<()> = Mutex::new(());

/// The text a thread is about: the words themselves and a little around them,
/// so they can be found again after edits elsewhere.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Anchor {
    pub path: String,
    pub line: u32,
    pub quote: String,
    #[serde(default)]
    pub before: String,
    #[serde(default)]
    pub after: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    pub author: String,
    pub body: String,
    pub at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub number: u64,
    pub anchor: Anchor,
    pub author: String,
    pub body: String,
    pub at: String,
    pub resolved: bool,
    pub url: String,
    /// By comment id, which is also the order they were written in.
    pub replies: BTreeMap<u64, Reply>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Cache {
    /// "owner/repo@branch" these belong to.
    of: String,
    /// Newest change seen (GitHub's time); the next refresh starts there.
    since: Option<String>,
    threads: BTreeMap<u64, Thread>,
}

fn key(link: &Link) -> String {
    format!("{}/{}@{}", link.owner, link.repo, link.branch)
}

fn load(ws: &Workspace, link: &Link) -> Cache {
    let read = || serde_json::from_str::<Cache>(&fs::read_to_string(ws.resolve(CACHE_FILE).ok()?).ok()?).ok();
    read().filter(|c| c.of == key(link)).unwrap_or_else(|| Cache { of: key(link), ..Default::default() })
}

fn store(ws: &Workspace, cache: &Cache) -> Result<()> {
    let path = ws.resolve(CACHE_FILE)?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string(cache)?)?;
    fs::rename(tmp, path)?;
    Ok(())
}

fn list(cache: Cache) -> Vec<Thread> {
    cache.threads.into_values().collect()
}

/// A code fence longer than any run of backticks in the text. Inside it, an "@"
/// in the document (a .bib entry, say) doesn't notify a GitHub user of that name.
fn fence(text: &str) -> String {
    let longest = text.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    "`".repeat(longest.max(2) + 1)
}

fn issue_body(link: &Link, anchor: &Anchor, body: &str) -> Result<String> {
    // Escaped so that the quoted text can't end the hidden comment early.
    let mark = json!({ "branch": link.branch, "anchor": anchor }).to_string().replace('<', "\\u003c").replace('>', "\\u003e");
    let f = fence(&anchor.quote);
    let place = format!("{}, line {}", anchor.path, anchor.line);
    let pf = fence(&place);
    Ok(format!(
        "{}\n\n{MARK_OPEN}{mark}{MARK_CLOSE}\n\n---\n{pf} {place} {pf}\n\n{f}tex\n{}\n{f}\n\n_Written in TypeToTeX. Replies here show up in the app; closing this issue resolves the comment._",
        body.trim(),
        anchor.quote.trim_end()
    ))
}

fn text(v: &Value) -> String {
    v.as_str().unwrap_or_default().into()
}

/// A thread from an issue, if the issue is one of ours for this branch.
fn thread(issue: &Value, link: &Link) -> Option<Thread> {
    if issue.get("pull_request").is_some() {
        return None;
    }
    let full = issue["body"].as_str()?;
    let at = full.find(MARK_OPEN)?;
    let rest = &full[at + MARK_OPEN.len()..];
    let mark: Value = serde_json::from_str(&rest[..rest.find(MARK_CLOSE)?]).ok()?;
    if mark["branch"] != link.branch.as_str() {
        return None;
    }
    Some(Thread {
        number: issue["number"].as_u64()?,
        anchor: serde_json::from_value(mark["anchor"].clone()).ok()?,
        author: text(&issue["user"]["login"]),
        body: full[..at].trim().into(),
        at: text(&issue["created_at"]),
        resolved: issue["state"] == "closed",
        url: text(&issue["html_url"]),
        replies: BTreeMap::new(),
    })
}

fn reply_from(c: &Value) -> Option<(u64, u64, Reply)> {
    let issue = c["issue_url"].as_str()?.rsplit('/').next()?.parse().ok()?;
    Some((issue, c["id"].as_u64()?, Reply { author: text(&c["user"]["login"]), body: text(&c["body"]), at: text(&c["created_at"]) }))
}

/// What was last downloaded, without asking GitHub.
pub fn saved(ws: &Workspace, link: &Link) -> Vec<Thread> {
    list(load(ws, link))
}

/// Fetch what changed since last time, or everything when `full`.
pub fn refresh(api: &Api, ws: &Workspace, link: &Link, full: bool) -> Result<Vec<Thread>> {
    let _busy = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    let mut cache = if full { Cache { of: key(link), ..Default::default() } } else { load(ws, link) };
    let since = cache.since.as_ref().map(|s| format!("&since={s}")).unwrap_or_default();
    let base = format!("/repos/{}/{}/issues", link.owner, link.repo);
    // Replies first: if a thread appears between the two requests, its replies come next time.
    let (comments, asked_at) = api.pages_dated(&format!("{base}/comments?sort=updated&direction=asc&per_page=100{since}"), MAX_PAGES)?;
    let issues = api.pages(&format!("{base}?state=all&sort=updated&direction=asc&per_page=100{since}"), MAX_PAGES)?;
    // Everything up to the moment of the first request is in both lists, unless one was cut short.
    let cut = [&comments, &issues].into_iter().filter(|l| l.len() >= MAX_PAGES * 100).filter_map(|l| l.last()?["updated_at"].as_str()).min();
    let reached = cut.map(String::from).or(asked_at.as_deref().and_then(iso_date)).or(cache.since.clone());
    for issue in &issues {
        if let Some(mut t) = thread(issue, link) {
            if let Some(old) = cache.threads.remove(&t.number) {
                t.replies = old.replies;
            }
            cache.threads.insert(t.number, t);
        }
    }
    for (issue, id, reply) in comments.iter().filter_map(reply_from) {
        if let Some(t) = cache.threads.get_mut(&issue) {
            t.replies.insert(id, reply);
        }
    }
    cache.since = reached;
    store(ws, &cache)?;
    Ok(list(cache))
}

/// "Tue, 21 Dec 2026 19:44:08 GMT" as "2026-12-21T19:44:08Z".
fn iso_date(http: &str) -> Option<String> {
    const MONTHS: &str = "JanFebMarAprMayJunJulAugSepOctNovDec";
    let p: Vec<&str> = http.split_whitespace().collect();
    let [_, day, month, year, time, _] = p[..] else { return None };
    Some(format!("{year}-{:02}-{day:0>2}T{time}Z", MONTHS.find(month)? / 3 + 1))
}

fn not_blank(body: &str) -> Result<&str> {
    let body = body.trim();
    if body.is_empty() { Err(Error::GitHub("Write something first.".into())) } else { Ok(body) }
}

pub fn create(api: &Api, ws: &Workspace, link: &Link, anchor: Anchor, body: &str) -> Result<Vec<Thread>> {
    let _busy = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    let title = format!("Comment on {}, line {}", anchor.path, anchor.line);
    let issue = api.send(
        reqwest::Method::POST,
        &format!("/repos/{}/{}/issues", link.owner, link.repo),
        json!({ "title": title, "body": issue_body(link, &anchor, not_blank(body)?)? }),
    )?;
    let mut cache = load(ws, link);
    let t = thread(&issue, link).ok_or_else(|| Error::GitHub("GitHub didn't return the new comment.".into()))?;
    cache.threads.insert(t.number, t);
    store(ws, &cache)?;
    Ok(list(cache))
}

pub fn reply(api: &Api, ws: &Workspace, link: &Link, number: u64, body: &str) -> Result<Vec<Thread>> {
    let _busy = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    let c = api.send(
        reqwest::Method::POST,
        &format!("/repos/{}/{}/issues/{number}/comments", link.owner, link.repo),
        json!({ "body": not_blank(body)? }),
    )?;
    let mut cache = load(ws, link);
    if let (Some(t), Some((_, id, r))) = (cache.threads.get_mut(&number), reply_from(&c)) {
        t.replies.insert(id, r);
    }
    store(ws, &cache)?;
    Ok(list(cache))
}

pub fn set_resolved(api: &Api, ws: &Workspace, link: &Link, number: u64, resolved: bool) -> Result<Vec<Thread>> {
    let _busy = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    api.send(
        reqwest::Method::PATCH,
        &format!("/repos/{}/{}/issues/{number}", link.owner, link.repo),
        json!({ "state": if resolved { "closed" } else { "open" } }),
    )?;
    let mut cache = load(ws, link);
    if let Some(t) = cache.threads.get_mut(&number) {
        t.resolved = resolved;
    }
    store(ws, &cache)?;
    Ok(list(cache))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link() -> Link {
        Link { owner: "me".into(), repo: "paper".into(), branch: "main".into(), ..Default::default() }
    }

    #[test]
    fn reads_http_dates() {
        assert_eq!(iso_date("Mon, 21 Dec 2026 09:44:08 GMT").unwrap(), "2026-12-21T09:44:08Z");
        assert!(iso_date("nonsense").is_none());
    }

    #[test]
    fn a_thread_survives_the_trip_through_an_issue() {
        let anchor = Anchor { path: "refs.bib".into(), line: 3, quote: "@book{a --> ```x``` <b>".into(), before: "é\n".into(), after: "".into() };
        let body = issue_body(&link(), &anchor, "  Is this right?\n\nI doubt it. ").unwrap();
        assert!(body.contains("````tex\n@book"), "the fence is longer than the backticks inside");
        let issue = json!({ "number": 7, "body": body, "user": { "login": "ann" }, "created_at": "2026-01-01T00:00:00Z", "state": "closed", "html_url": "u" });
        let t = thread(&issue, &link()).unwrap();
        assert_eq!(t.anchor, anchor);
        assert_eq!(t.body, "Is this right?\n\nI doubt it.");
        assert!(t.resolved);
        // Another branch's comments, ordinary issues and pull requests are not ours.
        assert!(thread(&issue, &Link { branch: "draft".into(), ..link() }).is_none());
        assert!(thread(&json!({ "number": 1, "body": "A bug" }), &link()).is_none());
        assert!(thread(&json!({ "number": 1, "body": null }), &link()).is_none());
    }
}
