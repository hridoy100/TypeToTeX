// Fetches the model engine that comes with the app: llama.cpp's server, as its makers build it,
// into src-tauri/engine/, from where tauri.engine.json puts it in the installer.
//
//   node scripts/engine.mjs && npx tauri build --config src-tauri/tauri.engine.json
//
// Without it the app builds and runs all the same, and offers no built-in models. To move to a
// newer engine, change BUILD and the checksums. If the Mac app gets signed, these files have to
// be signed too, before the app is.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BUILD = "b13642";
// Only what the server needs. Graphics: Metal on a Mac, Vulkan elsewhere; without either it uses the processor.
const PACKS = {
  darwin: {
    file: "macos-arm64.tar.gz",
    sha256: "cd5db71ee7df422755713c3d94a3efd8d4bc4c4f58b8ec16f9dc8df11273ebcc",
    keep: /^(llama-server|LICENSE|lib(llama-server-impl|(llama-common|llama|mtmd|ggml|ggml-(base|cpu|blas|metal|rpc))\.1)\.dylib)$/,
    count: 12,
  },
  linux: {
    file: "ubuntu-vulkan-x64.tar.gz",
    sha256: "67486149d89cde5212721e86f3fb8fa10a6f9355162f908f5e93db69fb76d1bc",
    keep: /^(llama-server|LICENSE|libllama-server-impl\.so|lib(llama-common|llama|mtmd|ggml|ggml-base)\.so\.1|libggml-(vulkan|cpu-\w+)\.so)$/,
    count: 23,
  },
  win32: {
    file: "win-vulkan-x64.zip",
    sha256: "bc28e0f0d391e16449a807cea6ff3ab49b036aaab85c621f5e629d81a30db3b8",
    keep: /^(llama-server\.exe|LICENSE.*|(llama-server-impl|llama-common|llama|mtmd|ggml|ggml-base|ggml-vulkan|ggml-cpu-\w+|libomp)\.dll)$/,
    count: 24,
  },
};

const pack = PACKS[process.platform];
const out = fileURLToPath(new URL("../src-tauri/engine/", import.meta.url));
const url = `https://github.com/ggml-org/llama.cpp/releases/download/${BUILD}/llama-${BUILD}-bin-${pack.file}`;

const reply = await fetch(url);
if (!reply.ok) throw new Error(`${url}: ${reply.status}`);
const bytes = Buffer.from(await reply.arrayBuffer());
const sum = createHash("sha256").update(bytes).digest("hex");
if (sum !== pack.sha256) throw new Error(`${pack.file} has the checksum ${sum}, not ${pack.sha256}`);

const work = mkdtempSync(join(tmpdir(), "engine-"));
writeFileSync(join(work, pack.file), bytes);
// Windows' own tar opens zip files too; Git's, which may come first, doesn't.
const tar = process.platform === "win32" ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
execFileSync(tar, ["-xf", pack.file], { cwd: work });
const from = process.platform === "win32" ? work : join(work, `llama-${BUILD}`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const kept = readdirSync(from).filter((f) => pack.keep.test(f));
if (kept.length !== pack.count) throw new Error(`Expected ${pack.count} files, found ${kept.length}: ${kept.join(", ")}`);
// Links become the files they lead to, under the name the others ask for.
for (const f of kept) copyFileSync(realpathSync(join(from, f)), join(out, f));
// The Windows pack leaves out the engine's own licence.
copyFileSync(fileURLToPath(new URL("llama.cpp.LICENSE", import.meta.url)), join(out, "LICENSE"));
if (process.platform !== "win32") chmodSync(join(out, "llama-server"), 0o755);

if (process.platform === "win32") {
  // Microsoft's C++ runtime, which not every computer has, from the build tools' files meant for shipping.
  const vswhere = join(process.env["ProgramFiles(x86)"], "Microsoft Visual Studio", "Installer", "vswhere.exe");
  const find = (name) => execFileSync(vswhere, ["-latest", "-products", "*", "-find", `VC\\Redist\\MSVC\\**\\x64\\Microsoft.VC*.CRT\\${name}`], { encoding: "utf8" }).trim().split(/\r?\n/).filter((p) => p && !/onecore/i.test(p)).at(-1);
  for (const name of ["msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll"]) {
    const path = find(name);
    if (!path) throw new Error(`${name} isn't among the build tools' files`);
    copyFileSync(path, join(out, name));
  }
}
rmSync(work, { recursive: true, force: true });
const size = readdirSync(out).reduce((n, f) => n + readFileSync(join(out, f)).length, 0);
console.log(`llama.cpp ${BUILD}: ${readdirSync(out).length} files, ${Math.round(size / 1e6)} MB, in src-tauri/engine/`);
