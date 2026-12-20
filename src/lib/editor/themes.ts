// Editor colour themes. Each one sets CSS variables on the editor element,
// which the editor styles in theme.ts read. "typetotex" follows the app's own
// light or dark palette; the others are well-known public colour schemes.

export interface EditorColors {
  bg: string;
  fg: string;
  gutter: string; // line-number colour
  activeLine: string;
  selection: string;
  cursor: string;
  comment: string;
  keyword: string; // \begin, \end, math delimiters, \newcommand
  command: string; // other \commands
  heading: string; // \section{...}
  env: string; // environment names
  ref: string; // \ref, \cite, \usepackage...
  math: string; // inside $...$
  muted: string; // braces, escapes
}

export interface EditorTheme {
  id: string;
  name: string;
  dark: boolean;
  colors: EditorColors;
}

const themes: EditorTheme[] = [
  // ---- Light ----
  {
    id: "textmate", name: "TextMate", dark: false,
    colors: { bg: "#ffffff", fg: "#000000", gutter: "#999999", activeLine: "#f5f5f5", selection: "#b5d5ff", cursor: "#000000",
      comment: "#4c886b", keyword: "#0000ff", command: "#0000a2", heading: "#000000", env: "#318495", ref: "#6d79de", math: "#c5060b", muted: "#555555" },
  },
  {
    id: "eclipse", name: "Eclipse", dark: false,
    colors: { bg: "#ffffff", fg: "#000000", gutter: "#787878", activeLine: "#e8f2fe", selection: "#b5d5ff", cursor: "#000000",
      comment: "#3f7f5f", keyword: "#7f0055", command: "#7f0055", heading: "#000000", env: "#2a00ff", ref: "#0000c0", math: "#2a00ff", muted: "#555555" },
  },
  {
    id: "github-light", name: "GitHub Light", dark: false,
    colors: { bg: "#ffffff", fg: "#24292f", gutter: "#8c959f", activeLine: "#f6f8fa", selection: "#add6ff", cursor: "#24292f",
      comment: "#6e7781", keyword: "#cf222e", command: "#0550ae", heading: "#24292f", env: "#953800", ref: "#8250df", math: "#116329", muted: "#57606a" },
  },
  {
    id: "solarized-light", name: "Solarized Light", dark: false,
    colors: { bg: "#fdf6e3", fg: "#586e75", gutter: "#93a1a1", activeLine: "#eee8d5", selection: "#e2dcc6", cursor: "#586e75",
      comment: "#93a1a1", keyword: "#859900", command: "#268bd2", heading: "#073642", env: "#b58900", ref: "#6c71c4", math: "#d33682", muted: "#93a1a1" },
  },
  {
    id: "tomorrow", name: "Tomorrow", dark: false,
    colors: { bg: "#ffffff", fg: "#4d4d4c", gutter: "#a0a0a0", activeLine: "#efefef", selection: "#d6d6d6", cursor: "#4d4d4c",
      comment: "#8e908c", keyword: "#8959a8", command: "#4271ae", heading: "#4d4d4c", env: "#eab700", ref: "#3e999f", math: "#c82829", muted: "#8e908c" },
  },
  {
    id: "xcode", name: "Xcode", dark: false,
    colors: { bg: "#ffffff", fg: "#000000", gutter: "#a6a6a6", activeLine: "#ecf5ff", selection: "#b4d8fd", cursor: "#000000",
      comment: "#5d6c79", keyword: "#ad3da4", command: "#0f68a0", heading: "#000000", env: "#703daa", ref: "#3e8087", math: "#d12f1b", muted: "#6c6c6c" },
  },
  // ---- Dark ----
  {
    id: "dracula", name: "Dracula", dark: true,
    colors: { bg: "#282a36", fg: "#f8f8f2", gutter: "#6272a4", activeLine: "#44475a66", selection: "#44475a", cursor: "#f8f8f0",
      comment: "#6272a4", keyword: "#ff79c6", command: "#8be9fd", heading: "#f8f8f2", env: "#ffb86c", ref: "#bd93f9", math: "#f1fa8c", muted: "#a5a8c0" },
  },
  {
    id: "monokai", name: "Monokai", dark: true,
    colors: { bg: "#272822", fg: "#f8f8f2", gutter: "#90908a", activeLine: "#3e3d32", selection: "#49483e", cursor: "#f8f8f0",
      comment: "#75715e", keyword: "#f92672", command: "#66d9ef", heading: "#f8f8f2", env: "#a6e22e", ref: "#ae81ff", math: "#e6db74", muted: "#a6a69c" },
  },
  {
    id: "cobalt", name: "Cobalt", dark: true,
    colors: { bg: "#002240", fg: "#ffffff", gutter: "#7f8fa6", activeLine: "#00000059", selection: "#b36539bf", cursor: "#ffffff",
      comment: "#0088ff", keyword: "#ff9d00", command: "#ffee80", heading: "#ffffff", env: "#80ffbb", ref: "#ff628c", math: "#3ad900", muted: "#a5b8cc" },
  },
  {
    id: "nord", name: "Nord", dark: true,
    colors: { bg: "#2e3440", fg: "#d8dee9", gutter: "#616e88", activeLine: "#3b4252", selection: "#434c5e", cursor: "#d8dee9",
      comment: "#616e88", keyword: "#81a1c1", command: "#88c0d0", heading: "#eceff4", env: "#ebcb8b", ref: "#b48ead", math: "#a3be8c", muted: "#9aa4b8" },
  },
  {
    id: "solarized-dark", name: "Solarized Dark", dark: true,
    colors: { bg: "#002b36", fg: "#93a1a1", gutter: "#586e75", activeLine: "#073642", selection: "#0d4a5a", cursor: "#93a1a1",
      comment: "#586e75", keyword: "#859900", command: "#268bd2", heading: "#eee8d5", env: "#b58900", ref: "#6c71c4", math: "#d33682", muted: "#657b83" },
  },
  {
    id: "tomorrow-night", name: "Tomorrow Night", dark: true,
    colors: { bg: "#1d1f21", fg: "#c5c8c6", gutter: "#6b6e6c", activeLine: "#282a2e", selection: "#373b41", cursor: "#c5c8c6",
      comment: "#969896", keyword: "#b294bb", command: "#81a2be", heading: "#e0e0e0", env: "#f0c674", ref: "#8abeb7", math: "#cc6666", muted: "#969896" },
  },
  {
    id: "one-dark", name: "One Dark", dark: true,
    colors: { bg: "#282c34", fg: "#abb2bf", gutter: "#636d83", activeLine: "#2c313a", selection: "#3e4451", cursor: "#528bff",
      comment: "#7f848e", keyword: "#c678dd", command: "#61afef", heading: "#e6e6e6", env: "#d19a66", ref: "#56b6c2", math: "#98c379", muted: "#8b92a0" },
  },
  {
    id: "gruvbox-dark", name: "Gruvbox Dark", dark: true,
    colors: { bg: "#282828", fg: "#ebdbb2", gutter: "#7c6f64", activeLine: "#32302f", selection: "#504945", cursor: "#ebdbb2",
      comment: "#928374", keyword: "#fb4934", command: "#83a598", heading: "#fbf1c7", env: "#fabd2f", ref: "#d3869b", math: "#b8bb26", muted: "#a89984" },
  },
  {
    id: "twilight", name: "Twilight", dark: true,
    colors: { bg: "#141414", fg: "#f8f8f8", gutter: "#6e6e6e", activeLine: "#ffffff0f", selection: "#ddf0ff33", cursor: "#a7a7a7",
      comment: "#5f5a60", keyword: "#cda869", command: "#7587a6", heading: "#f8f8f8", env: "#f9ee98", ref: "#9b859d", math: "#8f9d6a", muted: "#a0a0a0" },
  },
];

/** The default theme: uses the app's own paper-and-ink colours (light or dark). */
export const TYPETOTEX_THEME = "typetotex";

export const editorThemes: ReadonlyArray<EditorTheme> = themes;

export function findTheme(id: string): EditorTheme | undefined {
  return themes.find((t) => t.id === id);
}

/** CSS custom properties for a theme, applied to the editor's host element. */
export function themeVariables(id: string): Record<string, string> {
  const theme = findTheme(id);
  if (!theme) return {}; // "typetotex": theme.ts falls back to the app palette
  const vars: Record<string, string> = {};
  for (const [key, value] of Object.entries(theme.colors)) vars[`--ed-${kebab(key)}`] = value;
  return vars;
}

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
