//! Combining two versions of `.typetotex/changes.json`, the file with everyone's
//! suggested changes (src/lib/suggest). A decision is remembered by the
//! suggestion's id, so there is never anything to ask: the result has every
//! suggestion of either version, less those that were decided on in either.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

/// Enough decisions that everyone has heard of the ones that are forgotten.
const SETTLED_KEPT: usize = 1000;

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Book {
    files: BTreeMap<String, Vec<Value>>,
    /// Ids start with the time, so in order the oldest come first.
    settled: BTreeSet<String>,
}

fn id(suggestion: &Value) -> &str {
    suggestion["id"].as_str().unwrap_or("")
}

pub fn merge(mine: &[u8], theirs: &[u8]) -> String {
    // A version that can't be read has nothing to add.
    let read = |bytes| serde_json::from_slice::<Book>(bytes).unwrap_or_default();
    let (mine, theirs) = (read(mine), read(theirs));
    let settled: BTreeSet<String> = mine.settled.union(&theirs.settled).cloned().collect();
    let mut files = mine.files;
    // Wherever a suggestion is here (its file may have been renamed), it isn't added again.
    let here: BTreeSet<String> = files.values().flatten().map(|s| id(s).to_string()).collect();
    for (path, list) in theirs.files {
        files.entry(path).or_default().extend(list.into_iter().filter(|s| !here.contains(id(s))));
    }
    for list in files.values_mut() {
        list.retain(|s| !id(s).is_empty() && !settled.contains(id(s)));
        list.sort_by_key(|s| (id(s).to_string(), s["from"].as_u64()));
    }
    files.retain(|_, list| !list.is_empty());
    let forget = settled.len().saturating_sub(SETTLED_KEPT);
    let book = Book { files, settled: settled.into_iter().skip(forget).collect() };
    write(&book)
}

/// The same layout as `write` in marks.ts, one suggestion to a line.
fn write(book: &Book) -> String {
    let text = |v: &dyn Fn() -> serde_json::Result<String>| v().unwrap_or_default();
    let files: Vec<String> = book.files.iter().map(|(path, list)| {
        let lines: Vec<String> = list.iter().map(|s| format!("      {}", text(&|| serde_json::to_string(s)))).collect();
        format!("    {}: [\n{}\n    ]", text(&|| serde_json::to_string(path)), lines.join(",\n"))
    }).collect();
    let files = if files.is_empty() { String::new() } else { format!("\n{}\n  ", files.join(",\n")) };
    format!("{{\n  \"files\": {{{files}}},\n  \"settled\": {}\n}}\n", text(&|| serde_json::to_string(&book.settled)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(files: &[(&str, &[&str])], settled: &[&str]) -> Vec<u8> {
        let files = files.iter().map(|(p, ids)| (p.to_string(), ids.iter().map(|id| serde_json::json!({ "at": 1, "id": id })).collect())).collect();
        write(&Book { files, settled: settled.iter().map(|s| s.to_string()).collect() }).into_bytes()
    }

    #[test]
    fn everything_from_both_less_what_was_decided() {
        let mine = book(&[("a.tex", &["1", "3"]), ("gone.tex", &["2"])], &["0"]);
        let theirs = book(&[("a.tex", &["1", "2", "4"]), ("b.tex", &["5"])], &["3"]);
        let both = book(&[("a.tex", &["1", "4"]), ("b.tex", &["5"]), ("gone.tex", &["2"])], &["0", "3"]);
        assert_eq!(merge(&mine, &theirs), String::from_utf8(both).unwrap());
        assert_eq!(merge(&mine, b"<<<<"), String::from_utf8(mine).unwrap());
    }
}
