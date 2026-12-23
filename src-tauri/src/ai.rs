//! Requests to a model server on this computer (Ollama, LM Studio and the like).
//! They go through here rather than the window, whose requests such servers may
//! refuse as coming from an unknown web page. Nothing beyond this computer can be
//! reached, so the document stays on it.

use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::sync::Notify;

use crate::error::{Error, Result};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    pub status: u16,
    pub body: String,
}

/// A piece of a reply, sent as it arrives.
#[derive(Debug, Clone, Serialize)]
pub struct Chunk {
    pub id: String,
    pub text: String,
}

/// Requests under way, by the window's id for them, to stop them.
static RUNNING: LazyLock<Mutex<HashMap<String, Arc<Notify>>>> = LazyLock::new(Default::default);

fn failed(e: impl std::fmt::Display) -> Error {
    Error::Io(std::io::Error::other(e.to_string()))
}

/// The address, if it is on this computer.
fn local(url: &str) -> Result<reqwest::Url> {
    let parsed = reqwest::Url::parse(url).map_err(failed)?;
    let here = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if here && matches!(parsed.scheme(), "http" | "https") {
        Ok(parsed)
    } else {
        Err(failed("Only a model server on this computer (localhost) can be used."))
    }
}

/// GET, or POST when there is a JSON `body`. `on_chunk` gets the reply piece by piece.
pub async fn request(id: String, url: &str, body: Option<String>, on_chunk: impl Fn(Chunk)) -> Result<Reply> {
    let url = local(url)?;
    // A redirect or a proxy could lead off this computer.
    let mut client = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).connect_timeout(Duration::from_secs(3));
    if body.is_none() {
        client = client.timeout(Duration::from_secs(5));
    }
    let client = client.build().map_err(failed)?;
    let key = crate::engine::key_for(&url);
    let mut request = match body {
        Some(json) => client.post(url).header("content-type", "application/json").body(json),
        None => client.get(url),
    };
    if let Some(key) = key {
        request = request.bearer_auth(key);
    }
    let stop = Arc::new(Notify::new());
    RUNNING.lock().unwrap().insert(id.clone(), stop.clone());
    let work = async {
        let mut response = request.send().await.map_err(failed)?;
        let status = response.status().as_u16();
        let mut bytes: Vec<u8> = Vec::new();
        let mut sent = 0;
        while let Some(piece) = response.chunk().await.map_err(failed)? {
            bytes.extend_from_slice(&piece);
            // A piece may end inside a character: keep that for the next one.
            let end = sent + whole(&bytes[sent..]);
            if end > sent {
                on_chunk(Chunk { id: id.clone(), text: String::from_utf8_lossy(&bytes[sent..end]).into_owned() });
                sent = end;
            }
        }
        Ok(Reply { status, body: String::from_utf8_lossy(&bytes).into_owned() })
    };
    // Dropping the request closes the connection, which makes the server stop too.
    let result = tokio::select! {
        r = work => r,
        _ = stop.notified() => Err(failed("cancelled")),
    };
    RUNNING.lock().unwrap().remove(&id);
    result
}

/// How many of the bytes make up whole characters.
fn whole(bytes: &[u8]) -> usize {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.len(),
        Err(e) if e.error_len().is_none() => e.valid_up_to(),
        Err(_) => bytes.len(),
    }
}

pub fn cancel(id: &str) {
    if let Some(stop) = RUNNING.lock().unwrap().get(id) {
        stop.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[test]
    fn reaches_only_this_computer() {
        for ok in ["http://localhost:11434/v1/models", "http://127.0.0.1:1234/v1", "http://[::1]:1/"] {
            assert!(local(ok).is_ok(), "{ok}");
        }
        for bad in ["http://example.com/v1", "http://localhost.example.com/", "http://localhost@example.com/", "file:///etc/passwd", "http://192.168.1.5/"] {
            assert!(local(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn keeps_characters_whole() {
        let bytes = "aé".as_bytes();
        assert_eq!(whole(&bytes[..2]), 1);
        assert_eq!(whole(bytes), 3);
        assert_eq!(whole(&[b'a', 0xff, b'b']), 3);
    }

    /// A server that answers with these pieces, then keeps the connection open if asked.
    fn serve(pieces: &'static [&'static str], hang: bool) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1/chat/completions", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let _ = s.read(&mut [0; 4096]);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n");
            for p in pieces {
                let _ = s.write_all(p.as_bytes());
                let _ = s.flush();
                std::thread::sleep(Duration::from_millis(60));
            }
            if hang {
                std::thread::sleep(Duration::from_secs(20));
            }
        });
        url
    }

    #[test]
    fn streams_a_reply() {
        let url = serve(&["data: one\n", "data: two\n"], false);
        let seen = Mutex::new(String::new());
        let reply = tauri::async_runtime::block_on(request("s".into(), &url, Some("{}".into()), |c| seen.lock().unwrap().push_str(&c.text))).unwrap();
        assert_eq!((reply.status, reply.body.as_str()), (200, "data: one\ndata: two\n"));
        assert_eq!(*seen.lock().unwrap(), reply.body);
    }

    #[test]
    fn stops_when_asked() {
        let url = serve(&["data: one\n"], true);
        let started = std::time::Instant::now();
        let result = tauri::async_runtime::block_on(request("c".into(), &url, Some("{}".into()), |c| cancel(&c.id)));
        assert_eq!(result.unwrap_err().to_string(), "cancelled");
        assert!(started.elapsed() < Duration::from_secs(5));
    }
}
