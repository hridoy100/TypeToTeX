// AI text suggestions: the model is shown the text around the cursor and asked how
// the sentence goes on. Only a model that is ready is used; nothing is downloaded
// for this, and the document stays on the computer like everything else here.
import { pickWriter, webllmBusy, type Model } from "./models";
import type { AiSettings } from "./settings";

export interface SuggestionContext {
  /** Text before the cursor (the end of it). */
  prefix: string;
  /** Text after the cursor (the start of it). */
  suffix: string;
}

export const CURSOR = "⟨CURSOR⟩";

export const SUGGEST_SYSTEM = `You are the autocomplete of a LaTeX editor. You are shown part of a document with ${CURSOR} where the writer is typing.
Reply with only the text to insert at ${CURSOR}: the rest of the current sentence or line, at most about 15 words.
Match the document's language, tone and terminology, and keep any LaTeX valid. Don't repeat text that is before or after ${CURSOR}.
Keep to what the document says: never make up results, numbers, names or citations.
No explanations, quotes or code fences. If nothing sensible fits, reply with nothing.`;

export function suggestPrompt({ prefix, suffix }: SuggestionContext): string {
  return `${prefix}${CURSOR}${suffix}`;
}

const MAX = 140;

/** Up to the end of its first sentence, if another one follows. */
function firstSentence(text: string): string {
  for (const m of text.matchAll(/[.!?](?=\s+[A-Z\\])/g)) {
    if (!/(?:^|[\s(~])(?:e\.g|i\.e|cf|vs|al|etc|Fig|Figs|Eq|Eqs|Sec|Tab|Ref|Dr|Prof|No|[A-Z])$/.test(text.slice(0, m.index))) return text.slice(0, m.index + 1);
  }
  return text;
}

/** Without the words at its end that lead to a number or a reference. */
function withoutLead(text: string): string {
  const lead = /(?:^|[\s~(,]+)(?:\$|[=<>~]|\\(?:approx|sim)|by|of|up|to|at|about|over|around|approximately|nearly|roughly|than|more|less|from|with|average|an|a|the|is|are|was|were|and|or|in|on|for|between|only|Tables?|Figures?|Sections?|Equations?|Fig\.|Eq\.)[\s~($,]*$/;
  let out = text;
  while (lead.test(out)) out = out.replace(lead, "");
  return out.replace(/[\s~($,]+$/, "");
}

/**
 * Without what the document doesn't back up: a citation nobody listed goes, and a number or a
 * label that isn't there ends the suggestion, with the words that led to it.
 */
function known(text: string, document: string): string {
  let out = text.replace(/~?\\[A-Za-z]*cite[A-Za-z]*\*?(?:\[[^\]]*\])*(?:\{([^{}]*)\}?)?/g, (m, keys?: string) => (keys && keys.split(",").every((k) => document.includes(k.trim())) ? m : ""));
  const figures = new Set(document.match(/\d+(?:[.,]\d+)*/g) ?? []);
  for (const m of out.matchAll(/\\[A-Za-z]*ref\{([^{}]*)\}?|\d+(?:[.,]\d+)*/g)) {
    if (m[1] !== undefined ? document.includes(`{${m[1]}}`) : figures.has(m[0])) continue;
    out = out.slice(0, m.index);
    out = withoutLead(out);
    if (out.trim().split(/\s+/).length < 2) return "";
    break;
  }
  return out;
}

/** Turn a model's reply into text that can follow the cursor, or null if it's unusable. */
export function cleanSuggestion(raw: string, { prefix, suffix }: SuggestionContext): string | null {
  let text = raw.replace(/^\s*```[a-z]*\n?|\n?```\s*$/g, "");
  // Some models echo the document: keep what they put at the cursor.
  const marker = text.indexOf(CURSOR);
  if (marker >= 0) text = text.slice(marker + CURSOR.length);
  text = text.replace(CURSOR, "");
  // A reply that starts by repeating the line typed so far.
  const line = prefix.slice(prefix.lastIndexOf("\n") + 1);
  if (line.trim().length >= 4 && text.trimStart().startsWith(line.trim())) text = text.trimStart().slice(line.trim().length);
  else {
    // Spaces may differ between the two.
    const end = prefix.trimEnd();
    text = /\s$/.test(prefix) ? text.trimStart() : text;
    for (let k = Math.min(text.length, 120); k >= 4; k--) {
      if (end.endsWith(text.slice(0, k)) && /^(?:\W|$)/.test(text.slice(k)) && /^(?:\s|$)/.test(end.at(-k - 1) ?? "")) {
        text = text.slice(k);
        break;
      }
    }
  }
  // One line, without wrapping quotes.
  text = text.replace(/^\n+/, "").split("\n")[0];
  if (/^\s*["“].*["”]\s*$/.test(text)) text = text.trim().slice(1, -1);
  if (/[\s~]$|^$/.test(prefix)) text = text.trimStart();
  text = firstSentence(text.trimEnd());
  // In a formula, numbers are part of the notation.
  if (line.replace(/\\\$/g, "").split("$").length % 2) text = known(text, prefix + suffix);
  if (text.length > MAX) {
    const end = text.slice(0, MAX).search(/[.!?](\s|$)(?![\s\S]*[.!?](\s|$))/);
    text = end > 0 ? text.slice(0, end + 1) : text.slice(0, text.lastIndexOf(" ", MAX));
  }
  // Don't close what the text after the cursor already closes.
  const extra = (c: string, o: string) => text.split(c).length - text.split(o).length;
  while (extra("}", "{") > 0 && suffix.trimStart().startsWith("}") && text.endsWith("}")) text = text.slice(0, -1);
  if (text.endsWith("$") && suffix.startsWith("$") && text.split("$").length % 2 === 0) text = text.slice(0, -1);
  if (!/[A-Za-z0-9\\]/.test(text)) return null;
  // Already there.
  if (suffix.trimStart().startsWith(text.trim())) return null;
  return text;
}

let cached: { key: string; at: number; model: Model | null } | null = null;

/** Look again for a model, after one was downloaded or deleted. */
export const forgetModel = () => (cached = null);

/** The model for suggestions, if one is ready without a download or a question. */
export async function readyModel(s: AiSettings): Promise<Model | null> {
  if (!s.enabled || !s.suggestions) return null;
  const key = JSON.stringify([s.provider, s.builtinModel, s.model, s.serverUrl, s.serverModel, s.visionModel]);
  if (cached?.key === key && Date.now() - cached.at < 60_000) return cached.model;
  const model = await pickWriter(s);
  const ready = model ? (await model.readiness().catch(() => null))?.state === "ready" : false;
  cached = { key, at: Date.now(), model: ready ? model : null };
  return cached.model;
}

/** Ask for a suggestion; null when there's no ready model, or no good answer. */
export async function suggestText(ctx: SuggestionContext, signal: AbortSignal, settings: AiSettings, onText?: (soFar: string) => void): Promise<string | null> {
  const model = await readyModel(settings);
  if (!model || signal.aborted) return null;
  // Don't interrupt AI Fix on the same in-browser model.
  if (model.id === "webllm" && webllmBusy()) return null;
  // Stopped as soon as the sentence is there: small models like to go on.
  const enough = new AbortController();
  let done: string | null | undefined;
  let last = "";
  const watch = (soFar: string) => {
    if (done !== undefined || signal.aborted) return;
    // The last word may still be growing.
    const whole = soFar.replace(/\S*$/, "");
    if (!/\S/.test(whole)) return;
    const text = cleanSuggestion(whole, ctx);
    const plain = whole.trim().split(CURSOR).at(-1)!.trimStart();
    if (text && text.length < plain.trimEnd().length && plain.startsWith(text)) {
      done = text;
      enough.abort();
    }
    // Held back until it's clear what follows: "by up to" may lead to a made-up number.
    const safe = done ?? (text && withoutLead(text));
    if (safe && safe !== last && !/[\\{$][^\s}$]*$/.test(safe)) onText?.((last = safe));
  };
  try {
    const reply = await model.chat({ system: SUGGEST_SYSTEM, user: suggestPrompt(ctx), temperature: 0.2, maxTokens: 40, signal: AbortSignal.any([signal, enough.signal]), onText: watch });
    if (signal.aborted) return null;
    return done ?? cleanSuggestion(reply, ctx);
  } catch (e) {
    if (done !== undefined && !signal.aborted) return done;
    throw e;
  }
}
