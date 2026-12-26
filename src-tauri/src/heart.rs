//! Heart, a natural voice that can be downloaded: the Kokoro model, run on the processor.
//! The window turns text into the model's sounds (src/lib/voice/heart.ts) and plays what comes back.

use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use rten::{Model, NodeId, ValueOrView};
use rten_tensor::prelude::*;
use rten_tensor::{NdTensor, Tensor};
use serde::Deserialize;

use crate::error::Result;
use crate::models::{self, failed, Part, Progress, Status, Wanted};

#[derive(Deserialize)]
struct File {
    #[serde(flatten)]
    part: Part,
    url: String,
}

#[derive(Deserialize)]
struct Voice {
    id: String,
    files: Vec<File>,
}

/// The same list the window shows the size of.
static VOICE: LazyLock<Voice> = LazyLock::new(|| serde_json::from_str(include_str!("../../src/lib/voice/heart.json")).expect("heart.json"));

/// Numbers that say how Heart sounds, for each length of text.
const STYLE: usize = 256;
/// The most sounds the model takes at once, with a silence at each end.
const LONGEST: usize = 512;
/// Not used for this long, the model leaves the memory.
const REST: Duration = Duration::from_secs(300);

struct Loaded {
    model: Model,
    style: Vec<f32>,
    used: Instant,
}
static LOADED: Mutex<Option<Loaded>> = Mutex::new(None);

pub fn id() -> &'static str {
    &VOICE.id
}

fn path(name: &str) -> PathBuf {
    models::folder().join(id()).join(name)
}

fn wanted() -> Vec<Wanted<'static>> {
    VOICE.files.iter().map(|f| Wanted { part: &f.part, url: f.url.clone(), path: path(&f.part.file) }).collect()
}

pub fn status() -> Status {
    models::status(id(), &wanted())
}

pub fn download(on_progress: impl Fn(Progress)) -> Result<()> {
    models::get(id(), &wanted(), on_progress)
}

pub fn delete() -> Result<()> {
    // Windows can't delete a file that's in use.
    *LOADED.lock().unwrap() = None;
    models::remove(id())
}

/// One of the voice's own files, for the window's part of the work.
pub fn file(name: &str) -> Result<Vec<u8>> {
    let known = VOICE.files.iter().find(|f| f.part.file == name).ok_or_else(|| failed("The voice has no such file."))?;
    Ok(std::fs::read(path(&known.part.file))?)
}

fn load() -> Result<Loaded> {
    if !models::ready(&wanted()) {
        return Err(failed("The Heart voice isn't downloaded."));
    }
    let model = Model::load_file(path("model_fp16.onnx")).map_err(|e| failed(format!("The Heart voice couldn't be loaded: {e}")))?;
    let style = std::fs::read(path("af_heart.bin"))?.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    Ok(Loaded { model, style, used: Instant::now() })
}

/// The sound of `tokens`: 24,000 samples a second, 16 bits each.
pub fn speak(tokens: &[i32], speed: f32) -> Result<Vec<u8>> {
    if tokens.len() < 3 || tokens.len() > LONGEST {
        return Err(failed("That is too much or too little to say at once."));
    }
    let mut loaded = LOADED.lock().unwrap_or_else(|e| e.into_inner());
    if loaded.is_none() {
        *loaded = Some(load()?);
        std::thread::spawn(rest);
    }
    let voice = loaded.as_mut().unwrap();
    voice.used = Instant::now();
    let samples = say(voice, tokens, speed.clamp(0.5, 3.0)).map_err(|e| failed(format!("The Heart voice couldn't say this: {e}")))?;
    voice.used = Instant::now();
    Ok(samples.iter().flat_map(|s| ((s.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes()).collect())
}

fn say(voice: &Loaded, tokens: &[i32], speed: f32) -> std::result::Result<Vec<f32>, Box<dyn std::error::Error>> {
    let from = (tokens.len() - 2).min(voice.style.len() / STYLE - 1) * STYLE;
    let input = NdTensor::from_data([1, tokens.len()], tokens.to_vec());
    let style = NdTensor::from_data([1, STYLE], voice.style[from..from + STYLE].to_vec());
    let speed = NdTensor::from([speed]);
    let model = &voice.model;
    let mut inputs: Vec<(NodeId, ValueOrView)> = vec![(model.node_id("input_ids")?, input.view().into()), (model.node_id("style")?, style.view().into()), (model.node_id("speed")?, speed.view().into())];
    // The model settles the melody first; the sound is then made with a calmer one.
    let melody = model.node_id(MELODY)?;
    let [pitch] = model.run_n(inputs.clone(), [melody], None)?;
    let pitch: Tensor<f32> = pitch.try_into()?;
    let calmer = Tensor::from_data(&pitch.shape().to_vec(), calm(pitch.to_vec()));
    inputs.push((melody, calmer.view().into()));
    let [sound] = model.run_n(inputs, [model.node_id("waveform")?], None)?;
    let sound: Tensor<f32> = sound.try_into()?;
    Ok(sound.to_vec())
}

/// Where the model has the pitch, in hertz, for each moment of what it says.
const MELODY: &str = "/encoder/Squeeze_output_0";

/// The voice lifts the first strong word of every sentence by half, which is tiring in a table
/// or a list. What's well above its usual pitch is brought halfway back.
fn calm(mut pitch: Vec<f32>) -> Vec<f32> {
    let mut voiced: Vec<f32> = pitch.iter().copied().filter(|p| *p > 60.0).collect();
    if voiced.is_empty() {
        return pitch;
    }
    voiced.sort_by(f32::total_cmp);
    let high = voiced[voiced.len() / 2] * 1.1;
    for p in pitch.iter_mut().filter(|p| **p > high) {
        *p = high + (*p - high) * 0.5;
    }
    pitch
}

/// Waits until the voice hasn't been used for a while, and gives its memory back.
fn rest() {
    loop {
        std::thread::sleep(REST / 5);
        let mut loaded = LOADED.lock().unwrap_or_else(|e| e.into_inner());
        if loaded.as_ref().is_none_or(|l| l.used.elapsed() >= REST) {
            *loaded = None;
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_is_sound() {
        for f in &VOICE.files {
            assert!(f.part.sha256.len() == 64 && f.part.size > 0 && !f.part.file.contains(['/', '\\']), "{}", f.part.file);
            // From a commit, so what's behind the address never changes.
            assert!(f.url.starts_with("https://") && f.url.ends_with(&f.part.file) && f.url.split('/').any(|p| p.len() == 40), "{}", f.url);
        }
        assert!(file("../settings.json").is_err());
    }

    #[test]
    fn refuses_what_the_model_cannot_take() {
        assert!(speak(&[0, 0], 1.0).is_err());
        assert!(speak(&vec![1; LONGEST + 1], 1.0).is_err());
    }
    #[test]
    fn evens_out_only_the_highest_pitch() {
        assert_eq!(calm(vec![0.0, 200.0, 200.0, 200.0, 180.0, 300.0]), vec![0.0, 200.0, 200.0, 200.0, 180.0, 260.0]);
        assert_eq!(calm(vec![0.0, 0.0]), vec![0.0, 0.0]);
    }
}
