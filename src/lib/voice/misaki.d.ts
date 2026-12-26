// The part of misaki-js used here; the package has no types of its own.
declare module "misaki-js" {
  export function createEnglishG2P(files: {
    json: (name: string) => Promise<unknown>;
    binary: (name: string) => Promise<ArrayBuffer>;
  }): (accent: "us" | "gb") => Promise<(text: string) => string>;
}
