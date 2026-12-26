import { describe, expect, it } from "vitest";
import { offered, pick } from "./speaker";

const voice = (name: string, lang: string, localService = true, usual = false) => ({ name, lang, voiceURI: name, localService, default: usual });

describe("voices", () => {
  const list = offered([voice("Hedda", "de-DE"), voice("Google US English", "en-US", false, true), voice("Bubbles", "en-US"), voice("Zira", "en-US"), voice("Hazel", "en_GB"), voice("Zira", "en-US")]);
  it("offers this computer's own, English first, never those of an online service", () => {
    expect(list.map((v) => `${v.name} ${v.language}`)).toEqual(["Hazel en-GB", "Zira en-US", "Hedda de-DE"]);
  });
  it("uses the chosen one, else English as the user speaks it", () => {
    expect(pick(list, "Hedda")!.name).toBe("Hedda");
    expect(pick(list, "", "en-GB")!.name).toBe("Hazel");
    expect(pick(list, "gone", "de-DE")!.name).toBe("Zira");
    expect(pick(list.slice(2), "")!.name).toBe("Hedda");
    expect(pick([], "")).toBeNull();
  });
});
