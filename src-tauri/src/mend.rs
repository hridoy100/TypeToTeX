//! Making half-typed LaTeX typesettable, for the live preview. The changes are only
//! ever made to the preview's copy of the text, never to the user's file.

use std::collections::HashMap;

/// Environments whose contents aren't LaTeX.
const VERBATIM: [&str; 5] = ["verbatim", "verbatim*", "lstlisting", "minted", "comment"];

#[derive(Debug, Clone, PartialEq)]
enum Open {
    Brace,
    Dollar,
    Dollars,
    /// `\[` and `\(`
    Bracket,
    Paren,
    Left,
    Env(String),
}

impl Open {
    fn closer(&self) -> String {
        match self {
            Open::Brace => "}".into(),
            Open::Dollar => "$".into(),
            Open::Dollars => "$$".into(),
            Open::Bracket => "\\]".into(),
            Open::Paren => "\\)".into(),
            Open::Left => "\\right.".into(),
            Open::Env(name) => format!("\\end{{{name}}}"),
        }
    }
}

/// What is still open at the end of `text`, outermost first, and whether something
/// closed that was never opened. `\begin` and `\end` count only for `envs`.
fn scan(text: &str, envs: &[String]) -> (Vec<Open>, bool) {
    let mut open: Vec<Open> = Vec::new();
    let mut stray = false;
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        let mut close = None;
        match c {
            '%' => {
                rest = rest.find('\n').map_or("", |i| &rest[i..]);
                continue;
            }
            '{' => open.push(Open::Brace),
            '}' => close = Some(Open::Brace),
            '$' => {
                let kind = if rest.starts_with("$$") && open.last() != Some(&Open::Dollar) { Open::Dollars } else { Open::Dollar };
                rest = &rest[kind.closer().len()..];
                if open.last() == Some(&kind) {
                    open.pop();
                } else {
                    open.push(kind);
                }
                continue;
            }
            '\\' => {
                let after = &rest[1..];
                let name = command(after);
                if name.is_empty() {
                    let Some(symbol) = after.chars().next() else { break };
                    rest = &after[symbol.len_utf8()..];
                    match symbol {
                        '[' => open.push(Open::Bracket),
                        '(' => open.push(Open::Paren),
                        ']' => stray |= !shut(&mut open, &Open::Bracket),
                        ')' => stray |= !shut(&mut open, &Open::Paren),
                        _ => {}
                    }
                    continue;
                }
                rest = &after[name.len()..];
                match name {
                    "left" => open.push(Open::Left),
                    "right" => stray |= !shut(&mut open, &Open::Left),
                    "verb" => {
                        let body = rest.strip_prefix('*').unwrap_or(rest);
                        if let Some(d) = body.chars().next() {
                            let inside = &body[d.len_utf8()..];
                            rest = inside.find(d).map_or("", |i| &inside[i + d.len_utf8()..]);
                        }
                    }
                    "begin" | "end" => {
                        let Some((env, after)) = braced(rest) else { continue };
                        rest = after;
                        if name == "begin" && VERBATIM.contains(&env) {
                            let end = format!("\\end{{{env}}}");
                            rest = rest.find(&end).map_or("", |i| &rest[i + end.len()..]);
                        } else if envs.iter().any(|e| e == env) {
                            if name == "begin" {
                                open.push(Open::Env(env.into()));
                            } else {
                                stray |= !shut(&mut open, &Open::Env(env.into()));
                            }
                        }
                    }
                    _ => {}
                }
                continue;
            }
            _ => {}
        }
        if let Some(kind) = close {
            stray |= !shut(&mut open, &kind);
        }
        rest = &rest[c.len_utf8()..];
    }
    (open, stray)
}

/// Close the innermost `kind`; false if it isn't what was opened last.
fn shut(open: &mut Vec<Open>, kind: &Open) -> bool {
    let matches = open.last() == Some(kind);
    if let Some(i) = open.iter().rposition(|o| o == kind) {
        open.truncate(i);
    }
    matches
}

/// The letters at the start of `text`.
fn command(text: &str) -> &str {
    &text[..text.find(|c: char| !c.is_ascii_alphabetic()).unwrap_or(text.len())]
}

/// `{name}rest` as (name, rest).
fn braced(text: &str) -> Option<(&str, &str)> {
    let inside = text.strip_prefix('{')?;
    let end = inside.find(['}', '\n'])?;
    inside[end..].strip_prefix('}').map(|rest| (&inside[..end], rest))
}

/// Environments that begin more or fewer times than they end.
fn uneven_envs(text: &str) -> Vec<String> {
    let mut count: HashMap<&str, i32> = HashMap::new();
    for line in text.lines() {
        let line = without_comment(line);
        for (tag, step) in [("\\begin", 1), ("\\end", -1)] {
            for (i, _) in line.match_indices(tag) {
                if let Some((env, _)) = braced(&line[i + tag.len()..]) {
                    *count.entry(env).or_default() += step;
                }
            }
        }
    }
    let mut out: Vec<String> = count.into_iter().filter(|(_, n)| *n != 0).map(|(e, _)| e.to_string()).collect();
    out.sort();
    out
}

/// A line up to its comment, if it has one.
pub fn without_comment(line: &str) -> &str {
    let mut escaped = false;
    for (i, c) in line.char_indices() {
        match c {
            '%' if !escaped => return &line[..i],
            '\\' => escaped = !escaped,
            _ => escaped = false,
        }
    }
    line
}

/// Byte offset of a 1-based line and a column counted as the editor does, in UTF-16 units.
fn offset(text: &str, line: u32, column: u32) -> usize {
    let start = text.split_inclusive('\n').take(line.saturating_sub(1) as usize).map(str::len).sum::<usize>();
    let mut units = 0;
    for (i, c) in text[start..].char_indices() {
        if units >= column || c == '\n' {
            return start + i;
        }
        units += c.len_utf16() as u32;
    }
    text.len()
}

/// Close what is still open where the user is typing. Looks only at the paragraph
/// with the cursor, so a mistake elsewhere is left for TeX to report.
pub fn mend(text: &str, line: u32, column: u32) -> String {
    let cursor = offset(text, line, column);
    let from = paragraph_start(&text[..cursor]);
    let to = cursor + paragraph_end(&text[cursor..]);
    let envs = uneven_envs(text);

    let (mut before, mut after) = (&text[from..cursor], &text[cursor..to]);
    // A name still being typed, \begin{ite| or \begin{ite|}, isn't there yet.
    if let Some(i) = before.rfind("\\begin{").max(before.rfind("\\end{")) {
        let typed = &before[i..];
        if !typed.contains(['}', '\n']) {
            let ahead = after.strip_prefix('}');
            let name = &typed[typed.find('{').unwrap_or(0) + 1..];
            if ahead.is_none() || name.is_empty() || envs.iter().any(|e| e == name) {
                before = &before[..i];
                after = ahead.unwrap_or(after);
            }
        }
    }
    // A backslash on its own would swallow what comes next.
    if before.len() - before.trim_end_matches('\\').len() == 1 && !after.starts_with(|c: char| !c.is_whitespace() && c != '}' && c != '$') {
        before = &before[..before.len() - 1];
    }

    let whole = |closers: &str| format!("{before}{closers}{after}");
    let fine = |t: &str| {
        let (open, stray) = scan(t, &envs);
        open.is_empty() && !stray
    };
    let put = |paragraph: String| format!("{}{paragraph}{}", &text[..from], &text[to..]);
    if fine(&whole("")) {
        return put(whole(""));
    }
    let (open, _) = scan(before, &envs);
    let mut closers = String::new();
    for kind in open.iter().rev() {
        closers.push_str(&kind.closer());
        if fine(&whole(&closers)) {
            return put(whole(&closers));
        }
    }
    // Nothing here settles it: leave the text to TeX.
    put(whole(""))
}

fn paragraph_start(before: &str) -> usize {
    let mut at = before.rfind('\n').map_or(0, |i| i + 1);
    while at > 0 {
        let line = before[..at - 1].rfind('\n').map_or(0, |i| i + 1);
        if before[line..at].trim().is_empty() {
            break;
        }
        at = line;
    }
    at
}

fn paragraph_end(after: &str) -> usize {
    let mut at = 0;
    for (i, line) in after.split_inclusive('\n').enumerate() {
        if i > 0 && line.trim().is_empty() {
            break;
        }
        at += line.len();
    }
    // Without the line break that ends the paragraph.
    at - usize::from(after[..at].ends_with('\n'))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `|` marks the cursor.
    fn mended(text: &str) -> String {
        let at = text.find('|').unwrap();
        let line = text[..at].matches('\n').count() as u32 + 1;
        let column = text[..at].rsplit('\n').next().unwrap().encode_utf16().count() as u32;
        mend(&text.replacen('|', "", 1), line, column)
    }

    #[test]
    fn closes_what_is_open_at_the_cursor() {
        assert_eq!(mended("One.\n\nSome \\textbf{half| more.\n\nTwo {ok}."), "One.\n\nSome \\textbf{half} more.\n\nTwo {ok}.");
        assert_eq!(mended("Text $x + | and $y$ too."), "Text $x + $ and $y$ too.");
        assert_eq!(mended("é😀 \\[ \\frac{a}{b| \\]"), "é😀 \\[ \\frac{a}{b} \\]");
        assert_eq!(mended("\\( \\left( \\frac{a}{b|"), "\\( \\left( \\frac{a}{b}\\right.\\)");
        assert_eq!(mended("\\begin{itemize}\n\\item a|\n\nNext."), "\\begin{itemize}\n\\item a\\end{itemize}\n\nNext.");
    }

    #[test]
    fn drops_names_that_are_still_being_typed() {
        assert_eq!(mended("Now \\begin{ite|}\n\nNext."), "Now \n\nNext.");
        assert_eq!(mended("Now \\begin{ite|\n\nNext."), "Now \n\nNext.");
        assert_eq!(mended("\\textbf{a \\|}"), "\\textbf{a }");
        assert_eq!(mended("\\begin{center|}\nx\n\\end{center}"), "\\begin{center}\nx\n\\end{center}");
    }

    #[test]
    fn leaves_finished_text_alone() {
        for t in [
            "Fine $x$ and {y}|.",
            "\\begin{itemize}\n\\item a|\n\n\\item b\n\\end{itemize}",
            "50\\% of \\{ this|",
            "a % open { brace\nb|",
            "\\verb|{| and x",
            "one \\\\|\ntwo",
            "price \\$5|",
        ] {
            assert_eq!(mended(t), t.replacen('|', "", 1), "{t}");
        }
    }

    #[test]
    fn a_mistake_elsewhere_is_left_for_tex() {
        assert_eq!(mended("Bad {one.\n\nTyping here| now."), "Bad {one.\n\nTyping here now.");
    }
}
