// Editor look. Colours come from --ed-* variables set by the chosen editor
// theme (themes.ts); without one, they fall back to the app's own palette.
import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

const v = (name: string, fallback: string) => `var(--ed-${name}, ${fallback})`;

const bg = v("bg", "var(--paper-raised)");
const fg = v("fg", "var(--ink)");
const cursor = v("cursor", "var(--accent)");
const selection = v("selection", "var(--accent-soft)");

export const paperTheme = EditorView.theme({
  "&": { height: "100%", backgroundColor: bg, color: fg },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.65" },
  ".cm-content": { padding: "18px 0 40vh", caretColor: cursor },
  ".cm-line": { padding: "0 28px 0 12px" },
  ".cm-gutters": { backgroundColor: bg, color: v("gutter", "var(--ink-faint)"), border: "none", paddingLeft: "8px" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: fg },
  ".cm-activeLine": { backgroundColor: v("active-line", "color-mix(in srgb, var(--accent-soft) 45%, transparent)") },
  ".cm-cursor": { borderLeftColor: cursor, borderLeftWidth: "2px" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: `${selection} !important` },
  ".cm-matchingBracket": { backgroundColor: selection, outline: `1px solid ${cursor}` },
  ".cm-panels": { backgroundColor: "var(--paper)", color: "var(--ink)", borderColor: "var(--rule)" },
  ".cm-searchMatch": { backgroundColor: "color-mix(in srgb, #facc15 35%, transparent)" },
  ".cm-tooltip": { backgroundColor: "var(--paper-raised)", color: "var(--ink)", border: "1px solid var(--rule)", borderRadius: "6px" },
});

export const paperHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: t.comment, color: v("comment", "var(--ink-faint)"), fontStyle: "italic" },
    { tag: t.heading, color: v("heading", "var(--ink)"), fontWeight: "700" },
    { tag: [t.keyword, t.definitionKeyword], color: v("keyword", "var(--accent)") },
    { tag: t.tagName, color: v("command", "#0f766e") },
    { tag: t.typeName, color: v("env", "#b45309") },
    { tag: t.link, color: v("ref", "#7c3aed") },
    { tag: [t.special(t.variableName), t.variableName, t.number, t.operator], color: v("math", "#be185d") },
    { tag: [t.escape, t.brace, t.squareBracket], color: v("muted", "var(--ink-soft)") },
  ]),
);
