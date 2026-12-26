use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0} was not found")]
    NotFound(String),
    #[error("{0} is not a folder")]
    NotADirectory(String),
    #[error("{0} is outside the project folder")]
    OutsideProject(String),
    #[error("{0} already exists")]
    AlreadyExists(String),
    #[error("{0} is not a text file")]
    NotText(String),
    #[error("{0} was not found. Install a TeX distribution such as TeX Live or MiKTeX.")]
    NoTex(String),
    #[error("\"{0}\" is not a valid name")]
    InvalidName(String),
    #[error("no project is open")]
    NoProject,
    #[error("Someone pushed to this branch during the sync. Sync again to bring in their changes.")]
    PushRace,
    #[error("{0}")]
    GitHub(String),
    #[error("Live editing isn't available: {0}")]
    Live(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

// Commands return errors to the frontend as plain readable strings.
impl Serialize for Error {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Error>;
