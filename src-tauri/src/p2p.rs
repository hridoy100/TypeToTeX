//! Direct, encrypted connections between co-authors who have the same project open.
//!
//! There is no TypeToTeX server. Each app makes a key pair when a shared project
//! opens and publishes the public half in its presence check-in on GitHub (see
//! collab.rs), so only people with write access to the repository are ever
//! connected to. Computers find a direct path to each other with the help of a
//! relay; when there is none the relay passes the traffic on, still encrypted
//! from end to end. What is said over a connection is up to the interface
//! (src/lib/together): this file only carries text messages.

use iroh::endpoint::{presets, Connection, QuicTransportConfig, RecvStream, RelayMode, SendStream};
use iroh::{Endpoint, EndpointAddr, EndpointId, RelayUrl, SecretKey};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::mpsc;

use crate::error::{Error, Result};

const ALPN: &[u8] = b"typetotex/live/1";
/// The interface splits anything longer; more than this is not one of ours.
const LONGEST: u32 = 4 * 1024 * 1024;
/// How long to look for a relay before carrying on without one.
const RELAY_WAIT: Duration = Duration::from_secs(8);

/// Where an app can be reached.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Address {
    pub id: String,
    pub relay: Option<String>,
    /// Network addresses. Never published by a normal app, since a check-in is as
    /// public as its repository; only used with TYPETOTEX_RELAY=none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub direct: Vec<SocketAddr>,
}

impl Address {
    fn endpoint(&self) -> Option<EndpointAddr> {
        let mut addr = EndpointAddr::new(self.id.parse().ok()?);
        if let Some(relay) = self.relay.as_ref().and_then(|r| r.parse::<RelayUrl>().ok()) {
            addr = addr.with_relay_url(relay);
        }
        for ip in &self.direct {
            addr = addr.with_ip_addr(*ip);
        }
        Some(addr)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Event {
    /// A connection to someone is ready.
    Up { id: String },
    Down { id: String },
    Message { id: String, data: String },
    /// Someone who hasn't been seen on GitHub yet tried to connect. Looking again
    /// for check-ins finds them, if they belong here.
    Unknown { id: String },
}

type OnEvent = Arc<dyn Fn(Event) + Send + Sync>;

struct Line {
    /// Tells a new connection to the same person from the one it replaced.
    number: usize,
    out: mpsc::UnboundedSender<String>,
    connection: Connection,
}

struct Shared {
    endpoint: Endpoint,
    on_event: OnEvent,
    allowed: Mutex<HashSet<EndpointId>>,
    lines: Mutex<HashMap<EndpointId, Line>>,
    dialing: Mutex<HashSet<EndpointId>>,
    knocked: Mutex<HashSet<EndpointId>>,
}

/// The connections of the open project.
#[derive(Default)]
pub struct Links(Mutex<Option<Arc<Shared>>>);

fn failed(e: impl std::fmt::Display) -> Error {
    Error::Live(e.to_string())
}

/// Which relays to use: iroh's public ones, or your own through TYPETOTEX_RELAY.
/// "none" turns them off, for tests on one computer.
fn relay_mode() -> Result<RelayMode> {
    match std::env::var("TYPETOTEX_RELAY").ok().filter(|s| !s.is_empty()).as_deref() {
        None => Ok(RelayMode::Default),
        Some("none") => Ok(RelayMode::Disabled),
        Some(url) => Ok(RelayMode::custom([url.parse::<RelayUrl>().map_err(failed)?])),
    }
}

impl Links {
    fn current(&self) -> Option<Arc<Shared>> {
        self.0.lock().unwrap().clone()
    }

    /// Get ready to talk to others, with a new key. Returns where this app can be reached.
    pub async fn start(&self, on_event: impl Fn(Event) + Send + Sync + 'static) -> Result<Address> {
        self.stop();
        let mode = relay_mode()?;
        let relayed = !matches!(mode, RelayMode::Disabled);
        let quic = QuicTransportConfig::builder()
            .keep_alive_interval(Duration::from_secs(4))
            .max_idle_timeout(Some(Duration::from_secs(15).try_into().map_err(failed)?))
            .build();
        let endpoint = Endpoint::builder(presets::Minimal)
            .secret_key(SecretKey::generate())
            .relay_mode(mode)
            .proxy_from_env()
            .transport_config(quic)
            .alpns(vec![ALPN.to_vec()])
            .bind()
            .await
            .map_err(failed)?;
        if relayed {
            let _ = tokio::time::timeout(RELAY_WAIT, endpoint.online()).await;
        }
        let here = endpoint.addr();
        let address = Address {
            id: endpoint.id().to_string(),
            relay: here.relay_urls().next().map(|r| r.to_string()),
            direct: if relayed { Vec::new() } else { here.ip_addrs().copied().collect() },
        };
        let shared = Arc::new(Shared {
            endpoint,
            on_event: Arc::new(on_event),
            allowed: Mutex::default(),
            lines: Mutex::default(),
            dialing: Mutex::default(),
            knocked: Mutex::default(),
        });
        tauri::async_runtime::spawn(listen(shared.clone()));
        if let Some(old) = self.0.lock().unwrap().replace(shared) {
            old.close();
        }
        Ok(address)
    }

    pub fn stop(&self) {
        if let Some(old) = self.0.lock().unwrap().take() {
            old.close();
        }
    }

    /// The people to be connected to. Of any two, the one with the lower id calls the other.
    pub fn meet(&self, people: &[Address]) {
        let Some(shared) = self.current() else { return };
        let here = shared.endpoint.id();
        let people: Vec<EndpointAddr> = people.iter().filter_map(Address::endpoint).filter(|a| a.id != here).collect();
        *shared.allowed.lock().unwrap() = people.iter().map(|a| a.id).collect();
        // Someone who no longer has access is no longer talked to.
        for (id, line) in shared.lines.lock().unwrap().iter() {
            if !people.iter().any(|a| a.id == *id) {
                line.connection.close(0u32.into(), b"left");
            }
        }
        for addr in people {
            if shared.lines.lock().unwrap().contains_key(&addr.id) {
                continue;
            }
            if here < addr.id {
                if shared.dialing.lock().unwrap().insert(addr.id) {
                    tauri::async_runtime::spawn(call(shared.clone(), addr));
                }
            } else if shared.knocked.lock().unwrap().insert(addr.id) {
                tauri::async_runtime::spawn(knock(shared.clone(), addr));
            }
        }
    }

    /// Send a message to one person, or to everyone connected.
    pub fn send(&self, to: Option<&str>, data: String) {
        let Some(shared) = self.current() else { return };
        let to = to.map(|id| id.parse::<EndpointId>().ok());
        for (id, line) in shared.lines.lock().unwrap().iter() {
            if to.is_none() || to == Some(Some(*id)) {
                let _ = line.out.send(data.clone());
            }
        }
    }
}

impl Shared {
    fn close(&self) {
        for (_, line) in self.lines.lock().unwrap().drain() {
            line.connection.close(0u32.into(), b"bye");
        }
        let endpoint = self.endpoint.clone();
        tauri::async_runtime::spawn(async move { endpoint.close().await });
    }
}

async fn listen(shared: Arc<Shared>) {
    while let Some(incoming) = shared.endpoint.accept().await {
        let shared = shared.clone();
        tauri::async_runtime::spawn(async move {
            let Ok(connection) = incoming.await else { return };
            let id = connection.remote_id();
            if !shared.allowed.lock().unwrap().contains(&id) {
                connection.close(1u32.into(), b"unknown");
                (shared.on_event)(Event::Unknown { id: id.to_string() });
                return;
            }
            if let Ok((send, recv)) = connection.accept_bi().await {
                talk(shared, connection, send, recv).await;
            }
        });
    }
}

/// Call someone, a few times over: they may not have seen our check-in yet.
async fn call(shared: Arc<Shared>, addr: EndpointAddr) {
    let id = addr.id;
    for wait in [0, 1, 2, 4, 8, 15] {
        tokio::time::sleep(Duration::from_secs(wait)).await;
        if shared.endpoint.is_closed() || !shared.allowed.lock().unwrap().contains(&id) {
            break;
        }
        let Ok(connection) = shared.endpoint.connect(addr.clone(), ALPN).await else { continue };
        let Ok((send, recv)) = connection.open_bi().await else { continue };
        if talk(shared.clone(), connection, send, recv).await {
            break; // connected and later ended; the next check-in decides whether to call again
        }
    }
    shared.dialing.lock().unwrap().remove(&id);
}

/// Let someone who should call us know that we are here. If they haven't seen our
/// check-in yet they turn us away, look again, and then call.
async fn knock(shared: Arc<Shared>, addr: EndpointAddr) {
    if let Ok(connection) = shared.endpoint.connect(addr, ALPN).await {
        let _ = tokio::time::timeout(Duration::from_secs(2), connection.closed()).await;
        connection.close(0u32.into(), b"knock");
    }
}

/// Pass messages until the connection ends. False if the other side turned us away.
async fn talk(shared: Arc<Shared>, connection: Connection, mut send: SendStream, mut recv: RecvStream) -> bool {
    // An empty message from both sides says that both agree to talk.
    if write(&mut send, "").await.is_none() || read(&mut recv).await.is_none() {
        return false;
    }
    let id = connection.remote_id();
    let number = connection.stable_id();
    let (out, mut queue) = mpsc::unbounded_channel::<String>();
    let old = shared.lines.lock().unwrap().insert(id, Line { number, out, connection: connection.clone() });
    if let Some(old) = old {
        old.connection.close(0u32.into(), b"replaced");
        (shared.on_event)(Event::Down { id: id.to_string() });
    }
    (shared.on_event)(Event::Up { id: id.to_string() });
    let writer = tauri::async_runtime::spawn(async move {
        while let Some(data) = queue.recv().await {
            if write(&mut send, &data).await.is_none() {
                break;
            }
        }
    });
    while let Some(data) = read(&mut recv).await {
        (shared.on_event)(Event::Message { id: id.to_string(), data });
    }
    writer.abort();
    connection.close(0u32.into(), b"bye");
    let ours = {
        let mut lines = shared.lines.lock().unwrap();
        lines.get(&id).is_some_and(|l| l.number == number) && lines.remove(&id).is_some()
    };
    if ours {
        (shared.on_event)(Event::Down { id: id.to_string() });
    }
    true
}

/// Messages are UTF-8 text after their length.
async fn write(send: &mut SendStream, data: &str) -> Option<()> {
    send.write_all(&(data.len() as u32).to_be_bytes()).await.ok()?;
    send.write_all(data.as_bytes()).await.ok()
}

async fn read(recv: &mut RecvStream) -> Option<String> {
    let mut size = [0u8; 4];
    recv.read_exact(&mut size).await.ok()?;
    let size = u32::from_be_bytes(size);
    if size > LONGEST {
        return None;
    }
    let mut data = vec![0u8; size as usize];
    recv.read_exact(&mut data).await.ok()?;
    String::from_utf8(data).ok()
}
