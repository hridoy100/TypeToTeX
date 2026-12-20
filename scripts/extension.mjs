// Turns the web build in dist-extension/ into a Chrome extension: adds the
// manifest (with the app's version), the background script and icons, then zips it.
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const out = "dist-extension";
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
for (const f of ["background.js", "icon-32.png", "icon-128.png"]) cpSync(`extension/${f}`, `${out}/${f}`);
const manifest = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
manifest.version = version;
writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");
try {
  execFileSync("zip", ["-qr", "../TypeToTeX-Chrome.zip", "."], { cwd: out });
  console.log(`Built ${out}/ and TypeToTeX-Chrome.zip (version ${version})`);
} catch {
  console.log(`Built ${out}/ (version ${version}); zip not available, so no .zip`);
}
