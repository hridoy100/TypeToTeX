//! Combining two people's edits to the same text, line by line.
//!
//! Given the text both started from, edits to different places are combined
//! silently. Only places both changed differently are left for a person to decide.

use serde::Serialize;
use similar::{capture_diff_slices, Algorithm, DiffTag};
use std::ops::Range;

/// A stretch of the merged text.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Chunk {
    /// Settled: unchanged, or changed on one side only.
    Same { text: String },
    /// Both sides changed this differently.
    Conflict { mine: String, theirs: String },
}

/// Lines with their line endings, so joining them gives the text back exactly.
fn lines(text: &str) -> Vec<&str> {
    text.split_inclusive('\n').collect()
}

/// Changed regions as (range in `old`, range in `new`).
fn hunks(old: &[&str], new: &[&str]) -> Vec<(Range<usize>, Range<usize>)> {
    capture_diff_slices(Algorithm::Myers, old, new)
        .into_iter()
        .filter(|op| op.tag() != DiffTag::Equal)
        .map(|op| (op.old_range(), op.new_range()))
        .collect()
}

fn push_same(out: &mut Vec<Chunk>, text: String) {
    if text.is_empty() {
        return;
    }
    if let Some(Chunk::Same { text: last }) = out.last_mut() {
        last.push_str(&text);
    } else {
        out.push(Chunk::Same { text });
    }
}

/// One side's version of the base range `lo..hi`, given its hunks inside that range.
fn side(new: &[&str], group: &[(Range<usize>, Range<usize>)], lo: usize, hi: usize) -> String {
    let (first, last) = (&group[0], &group[group.len() - 1]);
    let start = first.1.start - (first.0.start - lo);
    let end = last.1.end + (hi - last.0.end);
    new[start..end].concat()
}

/// Merge two versions of `base`.
pub fn merge(base: &str, mine: &str, theirs: &str) -> Vec<Chunk> {
    let (b, m, t) = (lines(base), lines(mine), lines(theirs));
    let (hm, ht) = (hunks(&b, &m), hunks(&b, &t));
    let (mut i, mut j, mut pos) = (0, 0, 0);
    let mut out = Vec::new();
    while i < hm.len() || j < ht.len() {
        let lo = hm.get(i).map(|h| h.0.start).into_iter().chain(ht.get(j).map(|h| h.0.start)).min().unwrap();
        let mut hi = lo;
        let (i0, j0) = (i, j);
        // Grow the region while either side has a change that overlaps or touches it.
        loop {
            if i < hm.len() && hm[i].0.start <= hi {
                hi = hi.max(hm[i].0.end);
                i += 1;
            } else if j < ht.len() && ht[j].0.start <= hi {
                hi = hi.max(ht[j].0.end);
                j += 1;
            } else {
                break;
            }
        }
        push_same(&mut out, b[pos..lo].concat());
        pos = hi;
        match (i > i0, j > j0) {
            (true, false) => push_same(&mut out, side(&m, &hm[i0..i], lo, hi)),
            (false, true) => push_same(&mut out, side(&t, &ht[j0..j], lo, hi)),
            _ => {
                let (mine, theirs) = (side(&m, &hm[i0..i], lo, hi), side(&t, &ht[j0..j], lo, hi));
                if mine == theirs {
                    push_same(&mut out, mine);
                } else {
                    out.push(Chunk::Conflict { mine, theirs });
                }
            }
        }
    }
    push_same(&mut out, b[pos..].concat());
    out
}

/// Compare two versions with no common starting point: every difference is a conflict.
pub fn compare(mine: &str, theirs: &str) -> Vec<Chunk> {
    let (m, t) = (lines(mine), lines(theirs));
    let mut out = Vec::new();
    let mut pos = 0;
    for (rm, rt) in hunks(&m, &t) {
        push_same(&mut out, m[pos..rm.start].concat());
        pos = rm.end;
        out.push(Chunk::Conflict { mine: m[rm].concat(), theirs: t[rt].concat() });
    }
    push_same(&mut out, m[pos..].concat());
    out
}

/// The merged text, if nothing is left to decide.
pub fn settled(chunks: &[Chunk]) -> Option<String> {
    chunks
        .iter()
        .map(|c| match c {
            Chunk::Same { text } => Some(text.as_str()),
            Chunk::Conflict { .. } => None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = "one\ntwo\nthree\nfour\nfive\n";

    #[test]
    fn combines_edits_in_different_places() {
        let got = merge(BASE, "ONE\ntwo\nthree\nfour\nfive\n", "one\ntwo\nthree\nfour\nfive\nsix\n");
        assert_eq!(settled(&got).unwrap(), "ONE\ntwo\nthree\nfour\nfive\nsix\n");
        let got = merge(BASE, "one\nthree\nfour\nfive\n", "one\ntwo\nthree\nnew\nfour\nFIVE\n");
        assert_eq!(settled(&got).unwrap(), "one\nthree\nnew\nfour\nFIVE\n");
    }

    #[test]
    fn leaves_the_same_line_to_a_person() {
        let got = merge(BASE, "one\ntwo\nmine\nfour\nfive\n", "one\ntwo\ntheirs\nfour\nfive!\n");
        assert_eq!(
            got,
            [
                Chunk::Same { text: "one\ntwo\n".into() },
                Chunk::Conflict { mine: "mine\n".into(), theirs: "theirs\n".into() },
                Chunk::Same { text: "four\nfive!\n".into() },
            ]
        );
        assert!(settled(&got).is_none());
    }

    #[test]
    fn same_edit_on_both_sides_is_fine() {
        assert_eq!(settled(&merge(BASE, "one\nX\n", "one\nX\n")).unwrap(), "one\nX\n");
        assert_eq!(settled(&merge("", "", "")).unwrap(), "");
        assert_eq!(settled(&merge("a", "a", "b")).unwrap(), "b");
    }

    #[test]
    fn compares_without_a_common_start() {
        let got = compare("a\nb\nc\n", "a\nB\nc\n");
        assert_eq!(got[1], Chunk::Conflict { mine: "b\n".into(), theirs: "B\n".into() });
        assert_eq!(got.len(), 3);
    }

    /// Whatever the edits: one-sided changes always win, and picking one side of
    /// every conflict never loses that side's own lines.
    #[test]
    fn many_small_cases() {
        let mut seed = 7u32;
        let mut next = |n: u32| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed >> 16) % n
        };
        for _ in 0..4000 {
            let base: Vec<String> = (0..next(7)).map(|_| format!("{}\n", next(4))).collect();
            let mut edit = |tag: &str| {
                let mut v = base.clone();
                for _ in 0..next(3) {
                    let at = next(v.len() as u32 + 1) as usize;
                    if next(2) == 0 || at == v.len() {
                        v.insert(at, format!("{tag}{}\n", next(99)));
                    } else {
                        v.remove(at);
                    }
                }
                v.concat()
            };
            let (m, t, b) = (edit("m"), edit("t"), base.concat());
            assert_eq!(settled(&merge(&b, &m, &b)).unwrap(), m);
            assert_eq!(settled(&merge(&b, &b, &t)).unwrap(), t);
            for take_mine in [true, false] {
                let picked: String = merge(&b, &m, &t)
                    .into_iter()
                    .map(|c| match c {
                        Chunk::Same { text } => text,
                        Chunk::Conflict { mine, theirs } => if take_mine { mine } else { theirs },
                    })
                    .collect();
                let (source, tag) = if take_mine { (&m, 'm') } else { (&t, 't') };
                for line in source.lines().filter(|l| l.starts_with(tag)) {
                    assert!(picked.lines().any(|l| l == line), "{line} lost from {picked:?}");
                }
            }
        }
    }
}
