//! Reading aloud on Linux, where the app's window has no voices of its own: through Speech
//! Dispatcher, the service that screen readers use too. It lets one program speak at a time.
//! Windows and macOS have voices in the window (src/lib/voice/speaker.ts), and don't use this.

use serde::Serialize;

use crate::error::Result;

#[derive(Debug, Serialize, PartialEq)]
pub struct Voice {
    pub name: String,
    pub language: String,
}

#[cfg(target_os = "linux")]
pub use dispatcher::{list, speak, stop};

#[cfg(not(target_os = "linux"))]
pub use nothing::{list, speak, stop};

#[cfg(not(target_os = "linux"))]
mod nothing {
    use super::{Result, Voice};

    pub fn list() -> Result<Vec<Voice>> {
        Ok(Vec::new())
    }
    pub fn speak(_text: &str, _voice: &str, _language: &str, _speed: f64) -> Result<bool> {
        Ok(false)
    }
    pub fn stop() {}
}

#[cfg(target_os = "linux")]
mod dispatcher {
    use std::io::{BufRead, BufReader, Write};
    use std::os::unix::net::UnixStream;
    use std::path::PathBuf;
    use std::process::{Command, Stdio};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Mutex;

    use super::{Result, Voice};
    use crate::models::failed;

    /// The connection that is speaking.
    static SPEAKING: Mutex<Option<UnixStream>> = Mutex::new(None);

    /// How often it was asked to stop, for a stop that comes before there is anything to hear.
    static STOPS: AtomicU64 = AtomicU64::new(0);

    /// A conversation in the service's own protocol (SSIP): a command a line, and answers that
    /// begin with a number, whose last line has a space after it.
    struct Line {
        input: BufReader<UnixStream>,
        output: UnixStream,
    }

    fn address() -> Option<PathBuf> {
        if let Some(given) = std::env::var("SPEECHD_ADDRESS")
            .ok()
            .and_then(|a| a.strip_prefix("unix_socket:").map(PathBuf::from))
        {
            return Some(given);
        }
        Some(
            PathBuf::from(std::env::var_os("XDG_RUNTIME_DIR")?)
                .join("speech-dispatcher/speechd.sock"),
        )
    }

    impl Line {
        fn open() -> Result<Self> {
            let path = address().ok_or_else(|| failed("No speech service"))?;
            let stream = UnixStream::connect(&path).or_else(|_| {
                // It starts when it's first needed.
                Command::new("speech-dispatcher")
                    .arg("--spawn")
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()?;
                UnixStream::connect(&path)
            })?;
            let mut line = Line {
                input: BufReader::new(stream.try_clone()?),
                output: stream,
            };
            line.ask("SET SELF CLIENT_NAME user:TypeToTeX:reading")?;
            Ok(line)
        }

        /// The lines of the next answer, without their numbers, and the number.
        fn answer(&mut self) -> Result<(u16, Vec<String>)> {
            let mut lines = Vec::new();
            loop {
                let mut text = String::new();
                if self.input.read_line(&mut text)? == 0 {
                    return Err(failed("The speech service stopped."));
                }
                let text = text.trim_end();
                let code = text.get(..3).and_then(|c| c.parse().ok()).unwrap_or(0);
                lines.push(text.get(4..).unwrap_or_default().to_string());
                if text.as_bytes().get(3) != Some(&b'-') {
                    return Ok((code, lines));
                }
            }
        }

        fn ask(&mut self, command: &str) -> Result<Vec<String>> {
            write!(self.output, "{command}\r\n")?;
            let (code, lines) = self.answer()?;
            if (200..300).contains(&code) {
                Ok(lines)
            } else {
                Err(failed(format!(
                    "The speech service said: {}",
                    lines.join(" ")
                )))
            }
        }
    }

    pub fn list() -> Result<Vec<Voice>> {
        // Without the service there are no voices, which isn't an error.
        let Ok(mut line) = Line::open() else {
            return Ok(Vec::new());
        };
        let Ok(lines) = line.ask("LIST SYNTHESIS_VOICES") else {
            return Ok(Vec::new());
        };
        Ok(voices(&lines))
    }

    pub(super) fn voices(lines: &[String]) -> Vec<Voice> {
        let mut found: Vec<Voice> = Vec::new();
        for line in lines {
            let mut parts = line.split('\t');
            let (Some(name), Some(language)) = (parts.next(), parts.next()) else {
                continue;
            };
            // eSpeak lists every voice again with each of its hundred styles.
            if name.contains('+') || found.iter().any(|v| v.name == name) {
                continue;
            }
            found.push(Voice {
                name: name.into(),
                language: language.into(),
            });
        }
        found
    }

    /// The service's own scale: 0 is normal, 100 the fastest.
    pub(super) fn rate(speed: f64) -> i32 {
        (speed.clamp(0.25, 4.0).log2() * 50.0).round() as i32
    }

    /// One line, so nothing in it can be taken for the end of the text or a command.
    pub(super) fn one_line(text: &str) -> String {
        let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if line.starts_with('.') {
            format!(".{line}")
        } else {
            line
        }
    }

    /// Says `text`, and returns once it's said: false if it was stopped, or something else spoke.
    pub fn speak(text: &str, voice: &str, language: &str, speed: f64) -> Result<bool> {
        let stops = STOPS.load(Ordering::SeqCst);
        let mut line = Line::open().map_err(|_| failed("This computer has no voices yet. Install Speech Dispatcher (speech-dispatcher) with a voice such as eSpeak NG, and try again."))?;
        line.ask("SET SELF NOTIFICATION END ON")?;
        line.ask("SET SELF NOTIFICATION CANCEL ON")?;
        line.ask(&format!("SET SELF RATE {}", rate(speed)))?;
        let _ = line.ask(&format!("SET SELF LANGUAGE {}", one_line(language)));
        if !voice.is_empty() {
            // One that has been removed since: the usual voice speaks.
            let _ = line.ask(&format!("SET SELF SYNTHESIS_VOICE {}", one_line(voice)));
        }
        line.ask("SPEAK")?;
        {
            let mut speaking = SPEAKING.lock().unwrap();
            if STOPS.load(Ordering::SeqCst) != stops {
                return Ok(false);
            }
            *speaking = Some(line.output.try_clone()?);
        }
        line.ask(&format!("{}\r\n.", one_line(text)))?;
        loop {
            match line.answer()?.0 {
                702 => return Ok(true),
                703 => return Ok(false),
                _ => {}
            }
        }
    }

    /// Only what this app says: a screen reader goes on.
    pub fn stop() {
        let mut speaking = SPEAKING.lock().unwrap();
        STOPS.fetch_add(1, Ordering::SeqCst);
        if let Some(mut stream) = speaking.take() {
            let _ = stream.write_all(b"STOP SELF\r\n");
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn lists_each_voice_once() {
            let lines = [
                "English (America)\ten-US\tnone",
                "English (America)+Adam\ten-US\tAdam",
                "German\tde\tnone",
                "OK VOICE LIST SENT",
            ]
            .map(String::from);
            assert_eq!(
                voices(&lines),
                [
                    Voice {
                        name: "English (America)".into(),
                        language: "en-US".into()
                    },
                    Voice {
                        name: "German".into(),
                        language: "de".into()
                    }
                ]
            );
        }

        #[test]
        fn text_stays_one_line() {
            assert_eq!(one_line("a\r\n.\r\nSTOP ALL"), "a . STOP ALL");
            assert_eq!(one_line(". b"), ".. b");
        }

        #[test]
        fn normal_speed_is_zero() {
            assert_eq!(
                [rate(1.0), rate(2.0), rate(0.5), rate(100.0)],
                [0, 50, -50, 100]
            );
        }
    }
}
