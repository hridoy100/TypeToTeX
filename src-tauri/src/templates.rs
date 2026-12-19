//! Starter projects. Each template is a handful of files written into a new folder.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

use crate::error::{Error, Result};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateInfo {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
}

struct Template {
    info: TemplateInfo,
    files: &'static [(&'static str, &'static str)],
}

const BLANK: &str = r"\documentclass{article}

\begin{document}

Start writing here.

\end{document}
";

const ARTICLE: &str = r"\documentclass[11pt]{article}
\usepackage[T1]{fontenc}
\usepackage{amsmath, amssymb}
\usepackage{graphicx}
\usepackage[margin=1in]{geometry}
\usepackage[hidelinks]{hyperref}

\title{Your Title}
\author{Your Name}
\date{\today}

\begin{document}
\maketitle

\begin{abstract}
A short summary of the paper.
\end{abstract}

\section{Introduction}\label{sec:intro}
Write your introduction here. Cite sources like this~\cite{lamport1994}.

\section{Results}
An equation for reference:
\begin{equation}
  E = mc^2 \label{eq:energy}
\end{equation}
Equation~\eqref{eq:energy} is famous. Section~\ref{sec:intro} came first.

\bibliographystyle{plain}
\bibliography{references}

\end{document}
";

const REFERENCES: &str = r"@book{lamport1994,
  author    = {Leslie Lamport},
  title     = {{LaTeX}: A Document Preparation System},
  edition   = {2},
  publisher = {Addison-Wesley},
  year      = {1994}
}
";

const THESIS: &str = r"\documentclass[12pt,oneside]{report}
\usepackage[T1]{fontenc}
\usepackage{amsmath, amssymb}
\usepackage{graphicx}
\usepackage[margin=1in]{geometry}
\usepackage{setspace}
\usepackage[hidelinks]{hyperref}

\onehalfspacing

\title{Thesis Title}
\author{Your Name}
\date{\today}

\begin{document}

\begin{titlepage}
  \centering
  \vspace*{3cm}
  {\LARGE\bfseries Thesis Title\par}
  \vspace{1.5cm}
  {\large Your Name\par}
  \vfill
  A thesis submitted for the degree of\par
  Doctor of Philosophy\par
  \vspace{1cm}
  University Name\par
  \today
\end{titlepage}

\begin{abstract}
Summarise the thesis in one page.
\end{abstract}

\tableofcontents

\include{chapters/introduction}
\include{chapters/background}

\bibliographystyle{plain}
\bibliography{references}

\end{document}
";

const THESIS_INTRO: &str = r"\chapter{Introduction}\label{ch:intro}

State the problem, why it matters, and what this thesis contributes.

\section{Contributions}
\begin{itemize}
  \item First contribution.
  \item Second contribution.
\end{itemize}
";

const THESIS_BACKGROUND: &str = r"\chapter{Background}\label{ch:background}

Review the work this thesis builds on~\cite{lamport1994}. Chapter~\ref{ch:intro}
introduced the problem.
";

const BEAMER: &str = r"\documentclass{beamer}
\usetheme{default}
\usepackage{amsmath}

\title{Talk Title}
\author{Your Name}
\date{\today}

\begin{document}

\begin{frame}
  \titlepage
\end{frame}

\begin{frame}{Outline}
  \tableofcontents
\end{frame}

\section{Motivation}
\begin{frame}{Why this matters}
  \begin{itemize}
    \item<1-> First point
    \item<2-> Second point
  \end{itemize}
\end{frame}

\section{Results}
\begin{frame}{A key equation}
  \[
    \sum_{k=1}^{n} k = \frac{n(n+1)}{2}
  \]
\end{frame}

\end{document}
";

const LATEXMKRC: &str = "# latexmk settings for this project.\n# $pdf_mode = 1;  # 1 = pdflatex, 4 = lualatex, 5 = xelatex\n";

fn all() -> [Template; 4] {
    [
        Template {
            info: TemplateInfo { id: "blank", name: "Blank", description: "A single empty document" },
            files: &[("main.tex", BLANK)],
        },
        Template {
            info: TemplateInfo { id: "article", name: "Article", description: "Paper with abstract, sections, equations and a bibliography" },
            files: &[("main.tex", ARTICLE), ("references.bib", REFERENCES), ("figures/.keep", ""), (".latexmkrc", LATEXMKRC)],
        },
        Template {
            info: TemplateInfo { id: "thesis", name: "Thesis", description: "Report with title page, contents and one file per chapter" },
            files: &[
                ("main.tex", THESIS),
                ("chapters/introduction.tex", THESIS_INTRO),
                ("chapters/background.tex", THESIS_BACKGROUND),
                ("references.bib", REFERENCES),
                ("figures/.keep", ""),
                (".latexmkrc", LATEXMKRC),
            ],
        },
        Template {
            info: TemplateInfo { id: "slides", name: "Slides", description: "Beamer presentation with sections and overlays" },
            files: &[("main.tex", BEAMER)],
        },
    ]
}

pub fn list() -> Vec<TemplateInfo> {
    all().into_iter().map(|t| t.info).collect()
}

/// Create `parent/name` and fill it from the template. Returns the new folder.
pub fn create(parent: &Path, name: &str, template_id: &str) -> Result<PathBuf> {
    let name = name.trim();
    if name.is_empty() || name.contains(['/', '\\']) || name == "." || name == ".." {
        return Err(Error::InvalidName(name.to_string()));
    }
    let template = all().into_iter().find(|t| t.info.id == template_id).ok_or_else(|| Error::NotFound(template_id.to_string()))?;
    let dir = parent.join(name);
    if dir.exists() {
        return Err(Error::AlreadyExists(dir.display().to_string()));
    }
    for (rel, contents) in template.files {
        let path = dir.join(rel);
        fs::create_dir_all(path.parent().unwrap_or(&dir))?;
        fs::write(path, contents)?;
    }
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_each_template() {
        let dir = tempfile::tempdir().unwrap();
        for t in list() {
            let made = create(dir.path(), &format!("p-{}", t.id), t.id).unwrap();
            assert!(made.join("main.tex").is_file());
        }
        assert!(dir.path().join("p-thesis/chapters/introduction.tex").is_file());
    }

    #[test]
    fn refuses_bad_names_and_existing_folders() {
        let dir = tempfile::tempdir().unwrap();
        assert!(matches!(create(dir.path(), "../x", "blank"), Err(Error::InvalidName(_))));
        create(dir.path(), "paper", "blank").unwrap();
        assert!(matches!(create(dir.path(), "paper", "blank"), Err(Error::AlreadyExists(_))));
        assert!(matches!(create(dir.path(), "other", "nope"), Err(Error::NotFound(_))));
    }

    /// Templates must actually compile; runs only where TeX is installed.
    #[test]
    fn templates_compile() {
        if crate::toolchain::find("pdflatex").is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let has_pgf = std::process::Command::new("kpsewhich").arg("pgfmath.sty").output().map(|o| !o.stdout.is_empty()).unwrap_or(false);
        let ids: &[&str] = if has_pgf { &["blank", "article", "thesis", "slides"] } else { &["blank", "article", "thesis"] };
        for &id in ids {
            let made = create(dir.path(), id, id).unwrap();
            let out = crate::compile::build(&made, "main.tex", None, crate::compile::Mode::Full, &Default::default()).unwrap();
            assert!(out.ok, "{id} failed: {:?}", out.diagnostics);
        }
    }
}
