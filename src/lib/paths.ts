// Helpers for the project-relative, slash-separated paths the backend uses.

export const basename = (p: string) => p.slice(p.lastIndexOf("/") + 1);

export const dirname = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

export const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** True if `path` is `prefix` itself or lies inside the folder `prefix`. */
export const isWithin = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + "/");

/** After renaming `from` to `to`, where does `path` end up? */
export function movedPath(path: string, from: string, to: string): string {
  return isWithin(path, from) ? to + path.slice(from.length) : path;
}

const TEXT_EXTENSIONS = new Set([
  "tex", "ltx", "sty", "cls", "bib", "bst", "dtx", "ins", "txt", "md", "csv", "tsv",
  "json", "yaml", "yml", "latexmkrc", "cfg", "def", "tikz", "pgf", "lua", "py",
]);

export function extension(p: string): string {
  const name = basename(p);
  if (name === ".latexmkrc" || name === "latexmkrc") return "latexmkrc";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export const isEditable = (p: string) => TEXT_EXTENSIONS.has(extension(p));

/** A file name the user typed is valid if it has no slashes and is not empty or dots. */
export function validName(name: string): string | null {
  const n = name.trim();
  if (!n) return "Name can't be empty";
  if (n === "." || n === "..") return "That name is reserved";
  if (/[\\/:*?"<>|]/.test(n)) return "Names can't contain \\ / : * ? \" < > |";
  return null;
}

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  svg: "image/svg+xml", webp: "image/webp", bmp: "image/bmp", ico: "image/x-icon",
  tif: "image/tiff", tiff: "image/tiff", avif: "image/avif",
};

/** Files TypeToTeX can show read-only: images and PDFs. */
export function viewKind(p: string): "image" | "pdf" | null {
  const ext = extension(p);
  if (ext === "pdf") return "pdf";
  return ext in IMAGE_TYPES ? "image" : null;
}

export const imageMime = (p: string) => IMAGE_TYPES[extension(p)] ?? "application/octet-stream";
