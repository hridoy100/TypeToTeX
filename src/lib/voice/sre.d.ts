// The parts of the Speech Rule Engine used here; the package has no types of its own.
declare module "speech-rule-engine" {
  export function setupEngine(settings: { locale: string; domain: string; modality: string }): Promise<unknown>;
  export function engineReady(): Promise<unknown>;
  export function toSpeech(mathml: string): string;
}
