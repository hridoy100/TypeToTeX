//! Model files (GGUF) that the user has already, for the engine that comes with the app.
//! They stay where they are; the app keeps a list of them beside its own models.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, BufReader, Read, Seek};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::engine::Files;
use crate::error::Result;
use crate::models::{self, failed};

/// Ids of these start with it; no built-in model's does.
const OWN: &str = "file:";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Own {
    id: String,
    /// The file, or the first of its parts.
    path: PathBuf,
    /// What lets it look at pictures, if that was beside it.
    vision: Option<PathBuf>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub id: String,
    pub name: String,
    pub path: PathBuf,
    pub size: u64,
    pub sees: bool,
    pub there: bool,
}

/// Held while the list is changed.
static CHANGING: Mutex<()> = Mutex::new(());

pub fn is_own(id: &str) -> bool {
    id.starts_with(OWN)
}

fn read(folder: &Path) -> Vec<Own> {
    fs::read(folder.join("own.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn write(folder: &Path, list: &[Own]) -> Result<()> {
    fs::create_dir_all(folder)?;
    let new = folder.join("own.json.new");
    fs::write(&new, serde_json::to_vec_pretty(list).map_err(failed)?)?;
    Ok(fs::rename(new, folder.join("own.json"))?)
}

pub fn list() -> Vec<Status> {
    read(&models::folder()).iter().map(status).collect()
}

fn status(m: &Own) -> Status {
    let parts = parts(&m.path);
    let sizes: Vec<_> = parts.iter().map(|p| fs::metadata(p).ok().filter(|f| f.is_file()).map(|f| f.len())).collect();
    let stem = m.path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    Status {
        id: m.id.clone(),
        name: numbered(&stem).map_or(stem.clone(), |(name, _, _)| name.to_string()),
        path: m.path.clone(),
        size: sizes.iter().flatten().sum(),
        sees: m.vision.as_ref().is_some_and(|v| v.is_file()),
        there: sizes.iter().all(Option::is_some),
    }
}

/// Put a file on the list. Adding one again looks anew at what is beside it.
pub fn add(path: &Path) -> Result<Status> {
    add_to(&models::folder(), path)
}

fn add_to(folder: &Path, path: &Path) -> Result<Status> {
    let path = parts(path).swap_remove(0);
    let about = about(&path)?;
    if about.is_vision || about.architecture.contains("bert") {
        return Err(failed("This file is a helper for other models, not one that can write. Choose the model's own file."));
    }
    let id = format!("{OWN}{}", Sha256::digest(path.as_os_str().as_encoded_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect::<String>());
    let own = Own { id, vision: vision_for(&path, &about), path };
    let status = status(&own);
    if !status.there {
        return Err(failed("Some parts of this model are missing. They all have to be in one folder."));
    }
    let _lock = CHANGING.lock().unwrap();
    let mut list = read(folder);
    match list.iter_mut().find(|m| m.id == own.id) {
        Some(before) => *before = own,
        None => list.push(own),
    }
    write(folder, &list)?;
    Ok(status)
}

/// Take a model off the list. Its file stays.
pub fn remove(id: &str) -> Result<()> {
    let folder = models::folder();
    let _lock = CHANGING.lock().unwrap();
    let mut list = read(&folder);
    list.retain(|m| m.id != id);
    write(&folder, &list)
}

pub fn files(id: &str) -> Result<Files> {
    let own = read(&models::folder()).into_iter().find(|m| m.id == id).ok_or_else(|| failed("This model isn't on the list any more."))?;
    let status = status(&own);
    if !status.there {
        return Err(failed(format!("{} isn't there any more.", own.path.display())));
    }
    Ok(Files { weights: own.path, vision: own.vision.filter(|v| v.is_file()), size: status.size })
}

/// A name such as `model-00002-of-00003`, taken apart.
fn numbered(stem: &str) -> Option<(&str, u32, u32)> {
    let (rest, count) = stem.rsplit_once("-of-")?;
    let (name, number) = rest.rsplit_once('-')?;
    let whole = |s: &str| if s.len() == 5 { s.parse::<u32>().ok() } else { None };
    Some((name, whole(number)?, whole(count)?)).filter(|(_, n, count)| (1..=*count).contains(n))
}

/// All files of a model that is split into parts, which is loaded by the first one.
fn parts(path: &Path) -> Vec<PathBuf> {
    match path.file_stem().and_then(|s| s.to_str()).and_then(numbered) {
        Some((name, _, count)) => (1..=count).map(|n| path.with_file_name(format!("{name}-{n:05}-of-{count:05}.gguf"))).collect(),
        None => vec![path.to_path_buf()],
    }
}

/// What a model file says about itself.
#[derive(Debug, Default)]
struct About {
    architecture: String,
    /// It only lets another model see or hear.
    is_vision: bool,
    /// The width of the text model, or of the one a vision file is made for: they fit when it's the same.
    width: Option<u64>,
}

/// The vision file (mmproj) beside a model that fits it. Folders often have one, as LM Studio's do.
fn vision_for(path: &Path, about: &About) -> Option<PathBuf> {
    let width = about.width?;
    let mut fitting: Vec<PathBuf> = fs::read_dir(path.parent()?)
        .ok()?
        .filter_map(|e| Some(e.ok()?.path()))
        .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("gguf")) && p.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase().contains("mmproj")))
        .filter(|p| self::about(p).is_ok_and(|v| v.is_vision && v.width == Some(width)))
        .collect();
    // F16 runs everywhere; not every graphics card can do BF16.
    fitting.sort_by_key(|p| {
        let name = p.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
        (name.contains("bf16"), !name.contains("f16"), name)
    });
    fitting.into_iter().next()
}

fn about(path: &Path) -> Result<About> {
    let file = File::open(path)?;
    header(BufReader::new(file)).map_err(|_| failed(format!("{} isn't a model in the GGUF format, or it isn't complete.", path.file_name().unwrap_or_default().to_string_lossy())))
}

/// Read the facts at the start of a GGUF file, up to the ones needed.
fn header(mut f: impl Read + Seek) -> io::Result<About> {
    let bad = || io::Error::from(io::ErrorKind::InvalidData);
    if &bytes::<4>(&mut f)? != b"GGUF" || u32::from_le_bytes(bytes(&mut f)?) < 2 {
        return Err(bad());
    }
    let _tensors = number(&mut f)?;
    let mut out = About::default();
    for _ in 0..number(&mut f)? {
        let key = text(&mut f)?;
        let kind = u32::from_le_bytes(bytes(&mut f)?);
        if key == "general.architecture" && kind == STRING {
            out.architecture = text(&mut f)?;
            out.is_vision = out.architecture == "clip";
        } else if kind == UINT32 && (key == "clip.vision.projection_dim" || (!out.is_vision && key == format!("{}.embedding_length", out.architecture))) {
            out.width = Some(u32::from_le_bytes(bytes(&mut f)?).into());
        } else {
            skip(&mut f, kind, true)?;
        }
        if out.width.is_some() && !out.architecture.is_empty() {
            break;
        }
    }
    if out.architecture.is_empty() {
        return Err(bad());
    }
    Ok(out)
}

const UINT32: u32 = 4;
const STRING: u32 = 8;
const ARRAY: u32 = 9;

fn bytes<const N: usize>(f: &mut impl Read) -> io::Result<[u8; N]> {
    let mut b = [0; N];
    f.read_exact(&mut b)?;
    Ok(b)
}
fn number(f: &mut impl Read) -> io::Result<u64> {
    Ok(u64::from_le_bytes(bytes(f)?))
}
fn text(f: &mut impl Read) -> io::Result<String> {
    let length = number(f)?;
    if length > 1 << 16 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut b = vec![0; length as usize];
    f.read_exact(&mut b)?;
    Ok(String::from_utf8_lossy(&b).into_owned())
}
fn pass(f: &mut impl Seek, length: u64) -> io::Result<()> {
    f.seek_relative(i64::try_from(length).map_err(|_| io::ErrorKind::InvalidData)?)
}
fn skip(f: &mut (impl Read + Seek), kind: u32, arrays: bool) -> io::Result<()> {
    match kind {
        0 | 1 | 7 => pass(f, 1),
        2 | 3 => pass(f, 2),
        4..=6 => pass(f, 4),
        10..=12 => pass(f, 8),
        STRING => {
            let length = number(f)?;
            pass(f, length)
        }
        ARRAY if arrays => {
            let kind = u32::from_le_bytes(bytes(f)?);
            (0..number(f)?).try_for_each(|_| skip(f, kind, false))
        }
        _ => Err(io::ErrorKind::InvalidData.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    enum Value<'a> {
        Text(&'a str),
        Number(u32),
        Texts(&'a [&'a str]),
    }
    use Value::*;

    fn gguf(facts: &[(&str, Value)]) -> Vec<u8> {
        let text = |out: &mut Vec<u8>, s: &str| {
            out.extend((s.len() as u64).to_le_bytes());
            out.extend(s.as_bytes());
        };
        let mut out = b"GGUF\x03\0\0\0".to_vec();
        out.extend(0u64.to_le_bytes());
        out.extend((facts.len() as u64).to_le_bytes());
        for (key, value) in facts {
            text(&mut out, key);
            match value {
                Text(s) => {
                    out.extend(STRING.to_le_bytes());
                    text(&mut out, s);
                }
                Number(n) => {
                    out.extend(UINT32.to_le_bytes());
                    out.extend(n.to_le_bytes());
                }
                Texts(list) => {
                    out.extend(ARRAY.to_le_bytes());
                    out.extend(STRING.to_le_bytes());
                    out.extend((list.len() as u64).to_le_bytes());
                    list.iter().for_each(|s| text(&mut out, s));
                }
            }
        }
        out
    }
    fn model(width: u32) -> Vec<u8> {
        gguf(&[("general.architecture", Text("llama")), ("general.tags", Texts(&["a", "bc"])), ("llama.embedding_length", Number(width))])
    }
    fn vision(width: u32) -> Vec<u8> {
        gguf(&[("general.architecture", Text("clip")), ("clip.vision.embedding_length", Number(9)), ("clip.vision.projection_dim", Number(width))])
    }

    #[test]
    fn adds_a_model_with_the_vision_file_that_fits() {
        let dir = tempfile::tempdir().unwrap();
        let (list, at) = (dir.path().join("list"), |n: &str| dir.path().join(n));
        fs::write(at("Big-Q4.gguf"), model(64)).unwrap();
        fs::write(at("mmproj-other.gguf"), vision(32)).unwrap();
        assert!(!add_to(&list, &at("Big-Q4.gguf")).unwrap().sees);
        fs::write(at("mmproj-BF16.gguf"), vision(64)).unwrap();
        fs::write(at("mmproj-F16.gguf"), vision(64)).unwrap();
        let added = add_to(&list, &at("Big-Q4.gguf")).unwrap();
        assert_eq!((added.name.as_str(), added.sees, added.there), ("Big-Q4", true, true));
        assert!(is_own(&added.id));
        // Once on the list, however often it's added.
        let kept = read(&list);
        assert_eq!((kept.len(), kept[0].vision.clone()), (1, Some(at("mmproj-F16.gguf"))));
        fs::remove_file(at("Big-Q4.gguf")).unwrap();
        assert!(!status(&kept[0]).there);
    }

    #[test]
    fn takes_a_model_in_parts_by_any_of_them() {
        let dir = tempfile::tempdir().unwrap();
        let part = |n| dir.path().join(format!("Huge-0000{n}-of-00002.gguf"));
        fs::write(part(2), b"GGUF").unwrap();
        assert!(add_to(dir.path(), &part(2)).is_err());
        fs::write(part(1), model(64)).unwrap();
        let added = add_to(dir.path(), &part(2)).unwrap();
        assert_eq!((added.name.as_str(), added.path, added.size), ("Huge", part(1), model(64).len() as u64 + 4));
        assert_eq!(numbered("a-00003-of-00002"), None);
    }

    #[test]
    fn refuses_what_cannot_write() {
        let dir = tempfile::tempdir().unwrap();
        let refused = |contents: &[u8]| {
            let path = dir.path().join("x.gguf");
            fs::write(&path, contents).unwrap();
            add_to(dir.path(), &path).unwrap_err().to_string()
        };
        assert!(refused(&vision(64)).contains("helper"));
        assert!(refused(&gguf(&[("general.architecture", Text("nomic-bert")), ("nomic-bert.embedding_length", Number(1))])).contains("helper"));
        for broken in [&b"PK\x03\x04 something else"[..], b"", &model(64)[..40], b"GGUF\x03\0\0\0\0\0\0\0\0\0\0\0\x01\0\0\0\0\0\0\0\xff\xff\xff\xff\xff\xff\xff\xff"] {
            assert!(refused(broken).contains("GGUF"));
        }
        assert!(read(dir.path()).is_empty());
    }
}
