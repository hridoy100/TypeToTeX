import { describe, expect, it } from "vitest";
import { editorThemes, themeVariables } from "./themes";

// Relative luminance per WCAG, for checking that text is readable.
function luminance(hex: string): number {
  const v = hex.replace("#", "").slice(0, 6);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(v.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

describe("editor themes", () => {
  it("have unique ids and a light/dark flag that matches the background", () => {
    const ids = editorThemes.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of editorThemes) expect(luminance(t.colors.bg) < 0.2).toBe(t.dark);
  });

  it("keep body text readable", () => {
    for (const t of editorThemes) expect(contrast(t.colors.fg, t.colors.bg), t.id).toBeGreaterThan(4.5);
  });

  it("turn colours into CSS variables", () => {
    const vars = themeVariables("dracula");
    expect(vars["--ed-bg"]).toBe("#282a36");
    expect(vars["--ed-active-line"]).toBe("#44475a66");
    expect(themeVariables("typetotex")).toEqual({});
  });
});
