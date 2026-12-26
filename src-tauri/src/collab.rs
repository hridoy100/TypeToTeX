//! Working on a project with other people, through its GitHub repository.
//!
//! - Roles: GitHub decides who can open the repository. `.typetotex/access.json`
//!   on the branch narrows that to "comment" or "view" for people who would
//!   otherwise be able to edit. Only repository admins change it from the app.
//! - Presence: each open project moves a hidden ref,
//!   `refs/typetotex/presence/<login>`, to a small commit whose message names the
//!   open file. It is not a branch, so the project's history stays clean.
//! - Review comments live in GitHub issues; see review.rs.
//!
//! The desktop window and the Chrome helper both reach this through `dispatch`.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::Mutex;

use crate::error::{Error, Result};
use crate::github::{Account, Api};
use crate::p2p::Address;
use crate::sync::{self, Link, Remote, SyncReport, Together};
use crate::workspace::Workspace;
use crate::review;

const ACCESS_FILE: &str = ".typetotex/access.json";
const PRESENCE: &str = "typetotex/presence";
/// How long a role is trusted before asking GitHub again, in seconds.
const ROLE_FRESH: u64 = 300;

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    #[default]
    Edit,
    Comment,
    View,
}

/// The signed-in account and the open project, for one request.
pub struct Ctx {
    pub account: Option<Account>,
    pub workspace: Option<Workspace>,
}

impl Ctx {
    fn account(&self) -> Result<&Account> {
        self.account.as_ref().ok_or_else(|| Error::GitHub("Sign in to GitHub first.".into()))
    }
    fn ws(&self) -> Result<&Workspace> {
        self.workspace.as_ref().ok_or(Error::NoProject)
    }
    fn link(&self) -> Result<Link> {
        sync::load_link(self.ws()?).ok_or_else(|| Error::GitHub("Link this project to a GitHub repository first.".into()))
    }
    fn api(&self) -> Result<Api> {
        Ok(Api::new(self.account()?.token.clone()))
    }
}

fn arg<T: DeserializeOwned>(args: &Value, key: &str) -> Result<T> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Value::Null)).map_err(|e| Error::GitHub(format!("bad argument {key}: {e}")))
}

pub fn dispatch(ctx: &Ctx, cmd: &str, a: &Value) -> Result<Value> {
    Ok(match cmd {
        "set_auto" => {
            let _lock = sync::lock(ctx.ws()?)?;
            let mut link = ctx.link()?;
            link.auto = arg(a, "auto")?;
            sync::save_link(ctx.ws()?, &link)?;
            Value::Null
        }
        "conflict" => {
            let (api, link) = (ctx.api()?, ctx.link()?);
            let detail = sync::conflict_detail(ctx.ws()?, &link, &api.branch(&link.owner, &link.repo, &link.branch), &arg::<String>(a, "path")?)?;
            serde_json::to_value(detail)?
        }
        "resolve_conflict" => {
            let _lock = sync::lock(ctx.ws()?)?;
            let (api, mut link) = (ctx.api()?, ctx.link()?);
            let remote = api.branch(&link.owner, &link.repo, &link.branch);
            let (path, mine, theirs): (String, String, String) = (arg(a, "path")?, arg(a, "mineId")?, arg(a, "theirsId")?);
            json!(sync::resolve_conflict(ctx.ws()?, &mut link, &remote, &path, &mine, &theirs, arg(a, "choice")?)?)
        }
        "team" => serde_json::to_value(team(&ctx.api()?, &ctx.link()?, &ctx.account()?.login)?)?,
        "invite" => {
            invite(&ctx.api()?, &ctx.link()?, &arg::<String>(a, "login")?, arg(a, "role")?)?;
            Value::Null
        }
        "set_role" => {
            set_role(&ctx.api()?, &ctx.link()?, &arg::<String>(a, "login")?, arg(a, "role")?)?;
            Value::Null
        }
        "remove_person" => {
            remove_person(&ctx.api()?, &ctx.link()?, &arg::<String>(a, "login")?, arg(a, "invitation")?)?;
            Value::Null
        }
        "invitations" => json!(invitations(&ctx.api()?)?),
        "accept_invitation" => {
            ctx.api()?.write(reqwest::Method::PATCH, &format!("/user/repository_invitations/{}", arg::<u64>(a, "id")?), None)?;
            Value::Null
        }
        "join" => json!(join(ctx.account()?, &arg::<String>(a, "parent")?, &arg::<String>(a, "owner")?, &arg::<String>(a, "repo")?, &arg::<String>(a, "branch")?)?),
        "announce" => {
            announce(&ctx.api()?, &ctx.link()?, &ctx.account()?.login, arg(a, "file")?, arg(a, "live")?)?;
            Value::Null
        }
        "leave" => {
            let link = ctx.link()?;
            ctx.api()?.write(reqwest::Method::DELETE, &format!("/repos/{}/{}/git/refs/{PRESENCE}/{}", link.owner, link.repo, ctx.account()?.login), None)?;
            Value::Null
        }
        "peers" => serde_json::to_value(peers(&ctx.api()?, &ctx.link()?)?)?,
        "live_states" => {
            let (api, link) = (ctx.api()?, ctx.link()?);
            json!(api.branch(&link.owner, &link.repo, &link.branch).live_states()?)
        }
        "bases" => json!(ctx.link()?.files),
        "base_text" => {
            // The GitHub version of a file that this folder last took in.
            let (api, link) = (ctx.api()?, ctx.link()?);
            let path = arg::<String>(a, "path")?;
            let id = link.files.get(&path).ok_or_else(|| Error::GitHub("This file isn't on GitHub yet.".into()))?;
            let here = std::fs::read(ctx.ws()?.resolve(&path)?).unwrap_or_default();
            if sync::blob_id(&here) == *id {
                return Ok(json!(String::from_utf8_lossy(&here)));
            }
            json!(String::from_utf8_lossy(&api.branch(&link.owner, &link.repo, &link.branch).blob(id)?))
        }
        "history" => {
            let (api, link) = (ctx.api()?, ctx.link()?);
            serde_json::to_value(api.branch(&link.owner, &link.repo, &link.branch).history(arg(a, "page")?)?)?
        }
        "version_changes" | "since_version" | "blob_text" | "restore_file" => {
            let (api, link) = (ctx.api()?, ctx.link()?);
            let remote = api.branch(&link.owner, &link.repo, &link.branch);
            match cmd {
                "version_changes" => json!(sync::version_changes(&remote, &arg::<String>(a, "sha")?, arg::<Option<String>>(a, "parent")?.as_deref())?),
                "since_version" => json!(sync::since_version(ctx.ws()?, &remote, &arg::<String>(a, "sha")?)?),
                // Null for a file that isn't text.
                "blob_text" => json!(String::from_utf8(remote.blob(&arg::<String>(a, "id")?)?).ok().filter(|t| !t.contains('\0'))),
                _ if link.role != Role::Edit => return Err(Error::GitHub("You can't change files in this project.".into())),
                _ => json!(sync::restore_file(ctx.ws()?, &remote, &arg::<String>(a, "path")?, &arg::<String>(a, "id")?)?),
            }
        }
        "comments" => serde_json::to_value(review::refresh(&ctx.api()?, ctx.ws()?, &ctx.link()?, arg::<Option<bool>>(a, "full")?.unwrap_or(false))?)?,
        "saved_comments" => serde_json::to_value(review::saved(ctx.ws()?, &ctx.link()?))?,
        "comment" => serde_json::to_value(review::create(&ctx.api()?, ctx.ws()?, &commenting(ctx)?, arg(a, "anchor")?, &arg::<String>(a, "body")?)?)?,
        "reply" => serde_json::to_value(review::reply(&ctx.api()?, ctx.ws()?, &commenting(ctx)?, arg(a, "number")?, &arg::<String>(a, "body")?)?)?,
        "set_resolved" => serde_json::to_value(review::set_resolved(&ctx.api()?, ctx.ws()?, &commenting(ctx)?, arg(a, "number")?, arg(a, "resolved")?)?)?,
        other => return Err(Error::GitHub(format!("unknown command {other}"))),
    })
}

/// The link, if this person may comment.
fn commenting(ctx: &Ctx) -> Result<Link> {
    let link = ctx.link()?;
    if link.role == Role::View {
        return Err(Error::GitHub("You have view-only access to this project.".into()));
    }
    Ok(link)
}

// ---------- Sync ----------

/// Sync the open project, checking first what this person may do.
pub fn sync(ctx: &Ctx, together: &Together) -> Result<SyncReport> {
    sync_with(&ctx.api()?, ctx.account()?, ctx.ws()?, together)
}

fn sync_with(api: &Api, account: &Account, ws: &Workspace, together: &Together) -> Result<SyncReport> {
    let _lock = sync::lock(ws)?;
    let mut tries = 0;
    loop {
        let mut link = sync::load_link(ws).ok_or_else(|| Error::GitHub("Link this project to a GitHub repository first.".into()))?;
        let remote = api.branch(&link.owner, &link.repo, &link.branch);
        let head = remote.head()?;
        if link.commit.is_none() || link.commit != head || link.role_at + ROLE_FRESH < sync::now() {
            link.role = access(api, &link, &account.login)?.role;
            link.role_at = sync::now();
        }
        match sync::run(ws, &mut link, &remote, head, together) {
            // A co-author's sync got in first: take in their change and go again.
            Err(Error::PushRace) if tries < 3 => tries += 1,
            done => return done,
        }
    }
}

/// Download a shared project into a new folder inside `parent`. Returns its path.
fn join(account: &Account, parent: &str, owner: &str, repo: &str, branch: &str) -> Result<String> {
    let dir = Path::new(parent).join(repo);
    if dir.exists() {
        return Err(Error::AlreadyExists(dir.display().to_string()));
    }
    std::fs::create_dir_all(&dir)?;
    let work = || {
        let ws = Workspace::open(&dir)?;
        sync::save_link(&ws, &Link { owner: owner.into(), repo: repo.into(), branch: branch.into(), auto: true, ..Default::default() })?;
        sync_with(&Api::new(account.token.clone()), account, &ws, &Together::default())
    };
    if let Err(e) = work() {
        // The folder is ours and new, so a half-finished download can go.
        let _ = std::fs::remove_dir_all(&dir);
        return Err(e);
    }
    Ok(dir.display().to_string())
}

// ---------- Roles ----------

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct AccessFile {
    /// Lowercase login -> role. Anyone not listed has what GitHub gives them.
    roles: BTreeMap<String, Role>,
}

struct Access {
    role: Role,
    admin: bool,
    org: bool,
    private: bool,
    roles: BTreeMap<String, Role>,
}

fn repo_path(link: &Link) -> String {
    format!("/repos/{}/{}", link.owner, link.repo)
}

/// A person's role, from GitHub's permissions and the access file.
fn effective(permissions: &Value, listed: Option<Role>) -> Role {
    let has = |p: &str| permissions[p].as_bool().unwrap_or(false);
    if has("admin") {
        Role::Edit
    } else if has("push") {
        listed.unwrap_or(Role::Edit)
    } else {
        match listed {
            Some(Role::View) => Role::View,
            _ => Role::Comment, // GitHub lets anyone who can read take part in issues
        }
    }
}

fn read_access_file(api: &Api, link: &Link) -> Result<(AccessFile, Option<String>)> {
    match api.content(&repo_path(link), ACCESS_FILE, &link.branch)? {
        // An unreadable file must not quietly give everyone edit access.
        Some((bytes, sha)) => {
            let file = serde_json::from_slice(&bytes).map_err(|_| Error::GitHub(format!("{ACCESS_FILE} in the repository is damaged, so roles can't be read. Fix or delete it on GitHub.")))?;
            Ok((file, Some(sha)))
        }
        None => Ok((AccessFile::default(), None)),
    }
}

fn access(api: &Api, link: &Link, login: &str) -> Result<Access> {
    let repo = api.get(&repo_path(link))?;
    let (file, _) = read_access_file(api, link)?;
    let permissions = &repo["permissions"];
    Ok(Access {
        role: effective(permissions, file.roles.get(&login.to_lowercase()).copied()),
        admin: permissions["admin"].as_bool().unwrap_or(false),
        org: repo["owner"]["type"] == "Organization",
        private: repo["private"].as_bool().unwrap_or(false),
        roles: file.roles,
    })
}

/// Record a role, or None to go back to what GitHub gives.
fn write_role(api: &Api, link: &Link, login: &str, role: Option<Role>) -> Result<()> {
    let key = login.to_lowercase();
    for attempt in 0.. {
        let (mut file, sha) = read_access_file(api, link)?;
        let before = file.roles.get(&key).copied();
        if before == role {
            return Ok(());
        }
        match role {
            Some(r) => file.roles.insert(key.clone(), r),
            None => file.roles.remove(&key),
        };
        match api.put_content(&repo_path(link), ACCESS_FILE, &link.branch, &serde_json::to_vec_pretty(&file)?, sha.as_deref(), "Update who can edit in TypeToTeX") {
            Err(Error::PushRace) if attempt < 3 => continue,
            done => return done,
        }
    }
    unreachable!()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Person {
    login: String,
    role: Role,
    /// Runs the repository on GitHub; their role can't be changed here.
    admin: bool,
    /// Set while they haven't accepted yet.
    invitation: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Team {
    people: Vec<Person>,
    /// Whether the signed-in user may invite people and change roles.
    can_manage: bool,
    /// Organization repositories have real read-only access; personal ones don't.
    org: bool,
    private: bool,
}

fn team(api: &Api, link: &Link, login: &str) -> Result<Team> {
    let access = access(api, link, login)?;
    let base = repo_path(link);
    let listed = |login: &str| access.roles.get(&login.to_lowercase()).copied();
    let mut people: Vec<Person> = Vec::new();
    // GitHub only shows the list to people who can push.
    match api.pages(&format!("{base}/collaborators?per_page=100"), 5) {
        Ok(items) => people.extend(items.iter().map(|c| {
            let login = c["login"].as_str().unwrap_or_default();
            Person {
                login: login.into(),
                role: effective(&c["permissions"], listed(login)),
                admin: c["permissions"]["admin"].as_bool().unwrap_or(false),
                invitation: None,
            }
        })),
        Err(e) if access.admin => return Err(e),
        Err(_) => people.push(Person { login: login.into(), role: access.role, admin: false, invitation: None }),
    }
    if access.admin {
        for i in api.pages(&format!("{base}/invitations?per_page=100"), 5)? {
            let login = i["invitee"]["login"].as_str().unwrap_or_default();
            let push = matches!(i["permissions"].as_str(), Some("write" | "maintain" | "admin"));
            people.push(Person {
                login: login.into(),
                role: effective(&json!({ "push": push }), listed(login)),
                admin: false,
                invitation: i["id"].as_u64(),
            });
        }
    }
    people.sort_by_key(|p| (p.invitation.is_some(), !p.admin, p.login.to_lowercase()));
    Ok(Team { people, can_manage: access.admin, org: access.org, private: access.private })
}

fn valid_login(login: &str) -> Result<&str> {
    let login = login.trim().trim_start_matches('@');
    let ok = !login.is_empty() && login.len() <= 60 && login.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok { Ok(login) } else { Err(Error::GitHub("Enter a GitHub username, such as octocat.".into())) }
}

fn put_collaborator(api: &Api, link: &Link, login: &str, role: Role, org: bool) -> Result<()> {
    // GitHub accepts a permission level only for repositories owned by an organization.
    let body = org.then(|| json!({ "permission": if role == Role::Edit { "push" } else { "pull" } }));
    api.write(reqwest::Method::PUT, &format!("{}/collaborators/{login}", repo_path(link)), Some(body.unwrap_or_else(|| json!({}))))?;
    Ok(())
}

fn manager(api: &Api, link: &Link) -> Result<Access> {
    let access = access(api, link, "")?;
    if !access.admin {
        return Err(Error::GitHub("Only the repository's owner or an admin can do this.".into()));
    }
    Ok(access)
}

fn invite(api: &Api, link: &Link, login: &str, role: Role) -> Result<()> {
    let login = valid_login(login)?;
    let access = manager(api, link)?;
    if !api.exists(&format!("/users/{login}"))? {
        return Err(Error::GitHub(format!("There is no GitHub user called {login}.")));
    }
    // The role goes first, so nobody can edit in the moment between the two steps.
    write_role(api, link, login, (role != Role::Edit).then_some(role))?;
    put_collaborator(api, link, login, role, access.org)
}

fn set_role(api: &Api, link: &Link, login: &str, role: Role) -> Result<()> {
    let login = valid_login(login)?;
    let access = manager(api, link)?;
    write_role(api, link, login, (role != Role::Edit).then_some(role))?;
    if access.org {
        put_collaborator(api, link, login, role, true)?;
    }
    Ok(())
}

fn remove_person(api: &Api, link: &Link, login: &str, invitation: Option<u64>) -> Result<()> {
    let login = valid_login(login)?;
    manager(api, link)?;
    let path = match invitation {
        Some(id) => format!("{}/invitations/{id}", repo_path(link)),
        None => format!("{}/collaborators/{login}", repo_path(link)),
    };
    api.write(reqwest::Method::DELETE, &path, None)?;
    write_role(api, link, login, None)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Invitation {
    id: u64,
    full_name: String,
    inviter: String,
}

/// Repositories the signed-in user has been invited to.
fn invitations(api: &Api) -> Result<Vec<Invitation>> {
    Ok(api
        .pages("/user/repository_invitations?per_page=100", 1)?
        .iter()
        .filter_map(|i| {
            Some(Invitation {
                id: i["id"].as_u64()?,
                full_name: i["repository"]["full_name"].as_str()?.into(),
                inviter: i["inviter"]["login"].as_str().unwrap_or_default().into(),
            })
        })
        .collect())
}

// ---------- Presence ----------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Peer {
    login: String,
    file: Option<String>,
    /// Where their app can be reached for live editing.
    live: Option<Address>,
    /// Only people who can push can check in, so this is what they may do.
    role: Role,
    /// When they last checked in, by GitHub's clock (ISO 8601).
    at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Peers {
    peers: Vec<Peer>,
    /// GitHub's clock now (an HTTP date), so a wrong clock here doesn't matter.
    now: Option<String>,
}

/// Commit id -> what it said, so each check-in is fetched once.
static SEEN: Mutex<Option<HashMap<String, Peer>>> = Mutex::new(None);
/// Repository -> a tree that exists there, for the check-in commits to point at.
static TREES: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

fn announce(api: &Api, link: &Link, login: &str, file: Option<String>, live: Option<Address>) -> Result<()> {
    let base = repo_path(link);
    let known = TREES.lock().unwrap().as_ref().and_then(|t| t.get(&base).cloned());
    let tree = match known {
        Some(t) => t,
        None => {
            let Some(head) = api.branch(&link.owner, &link.repo, &link.branch).head()? else { return Ok(()) };
            let tree = api.get(&format!("{base}/git/commits/{head}"))?["tree"]["sha"].as_str().unwrap_or_default().to_string();
            TREES.lock().unwrap().get_or_insert_default().insert(base.clone(), tree.clone());
            tree
        }
    };
    let message = json!({ "app": "TypeToTeX presence", "file": file, "live": live }).to_string();
    let commit = api.send(reqwest::Method::POST, &format!("{base}/git/commits"), json!({ "message": message, "tree": tree, "parents": [] }))?;
    let name = format!("{PRESENCE}/{login}");
    if !api.move_ref(&format!("{base}/git/refs/{name}"), commit["sha"].as_str().unwrap_or_default())? {
        api.send(reqwest::Method::POST, &format!("{base}/git/refs"), json!({ "ref": format!("refs/{name}"), "sha": commit["sha"] }))?;
    }
    Ok(())
}

fn peers(api: &Api, link: &Link) -> Result<Peers> {
    let base = repo_path(link);
    let (refs, now) = api.get_dated(&format!("{base}/git/matching-refs/{PRESENCE}/"))?;
    let mut peers = Vec::new();
    let mut seen = HashMap::new();
    for r in refs.as_array().into_iter().flatten().take(50) {
        let (Some(name), Some(sha)) = (r["ref"].as_str(), r["object"]["sha"].as_str()) else { continue };
        let known = SEEN.lock().unwrap().as_ref().and_then(|s| s.get(sha).cloned());
        let peer = match known {
            Some(p) => p,
            None => {
                let c = api.get(&format!("{base}/git/commits/{sha}"))?;
                let said: Value = c["message"].as_str().and_then(|m| serde_json::from_str(m).ok()).unwrap_or(Value::Null);
                Peer {
                    login: name.rsplit('/').next().unwrap_or_default().into(),
                    file: said["file"].as_str().map(String::from),
                    live: serde_json::from_value(said["live"].clone()).ok(),
                    role: Role::View,
                    at: c["committer"]["date"].as_str().unwrap_or_default().into(),
                }
            }
        };
        seen.insert(sha.to_string(), peer.clone());
        peers.push(peer);
    }
    *SEEN.lock().unwrap() = Some(seen);
    if !peers.is_empty() {
        let (access, _) = read_access_file(api, link)?;
        for p in &mut peers {
            // The owner can always edit, whatever the file says.
            let owner = p.login.eq_ignore_ascii_case(&link.owner);
            p.role = access.roles.get(&p.login.to_lowercase()).copied().filter(|_| !owner).unwrap_or_default();
        }
    }
    Ok(Peers { peers, now })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_never_exceed_what_github_allows() {
        let admin = json!({ "admin": true, "push": true });
        let push = json!({ "admin": false, "push": true });
        let pull = json!({ "admin": false, "push": false, "pull": true });
        assert_eq!(effective(&admin, Some(Role::View)), Role::Edit);
        assert_eq!(effective(&push, None), Role::Edit);
        assert_eq!(effective(&push, Some(Role::Comment)), Role::Comment);
        assert_eq!(effective(&pull, Some(Role::Edit)), Role::Comment);
        assert_eq!(effective(&pull, Some(Role::View)), Role::View);
        assert_eq!(effective(&Value::Null, None), Role::Comment);
    }

    #[test]
    fn accepts_only_plausible_usernames() {
        assert_eq!(valid_login(" @octo-cat ").unwrap(), "octo-cat");
        for bad in ["", "a/b", "a b", "me@example.com", "../x"] {
            assert!(valid_login(bad).is_err(), "{bad}");
        }
    }
}
