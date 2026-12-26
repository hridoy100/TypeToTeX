// Works out sounds beside the window, which would stand still while the dictionaries load.
import { loadSounds, pieces, tokens, type Sounds } from "./sounds";

type Ask = { files: Record<string, ArrayBuffer> } | { id: number; text: string };

let sounds: Promise<[Sounds, Record<string, number>]> | null = null;

self.onmessage = async ({ data }: MessageEvent<Ask>) => {
  if ("files" in data) {
    const file = async (name: string) => data.files[name];
    sounds = loadSounds(file).then((s) => [s, JSON.parse(new TextDecoder().decode(data.files["tokenizer.json"])).model.vocab]);
    sounds.catch(() => {});
    return;
  }
  try {
    const [say, known] = await sounds!;
    self.postMessage({ id: data.id, parts: pieces(say(data.text)).map((p) => tokens(p, known)).filter((t) => t.length > 2) });
  } catch (e) {
    self.postMessage({ id: data.id, error: String(e) });
  }
};
