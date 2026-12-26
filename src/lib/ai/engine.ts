// The search for a fix, apart from the app: AI Fix and the evaluation page
// (ai-eval.html) both run this, so what's measured is what ships.
import type { Diagnostic } from "../api";
import {
  AFTER, BEFORE, SYSTEM_PROMPT, adviceFor, braceFix, documentFix, tikzLibraryFix, applyProposal, excerpt, isLoaded, missingFileFix, structureExcerpt, structureFix, judge, lineShift, loadedPackages, parseReply, proposalsFromReply, ruleFix, userPrompt,
  type Proposal, type Verdict,
} from "./fix";
import type { Model } from "./models";
import { describeEdit, descriptionStyle, findFigures } from "../tex/figures";
import { DESCRIBE_SYSTEM, cleanDescription, describePrompt, mentions, guessedLayout, unsupported, unusable, withoutLayout } from "./describe";

export interface FixJob {
  target: Diagnostic;
  mainFile: string;
  /** Current text of the target's file and of the main document. */
  texts: Record<string, string>;
  /** Every file in the project, for errors about files that can't be found. */
  files?: string[];
  /** Every problem of the build that failed. */
  before: Diagnostic[];
  /** Typeset with these files replaced, in memory; returns the problems. */
  checkBuild: (changes: Record<string, string>) => Promise<Diagnostic[]>;
  signal?: AbortSignal;
  onPhase?: (phase: "thinking" | "checking", attempt: number) => void;
}

export interface Found {
  proposal: Proposal;
  verdict: Verdict;
  /** Model replies it took (0 for a rule). */
  replies: number;
}

/** Model replies tried per error before giving up. */
export const ATTEMPTS = 2;

const RANK: Record<Verdict["kind"], number> = { fixed: 0, partial: 1, failed: 2 };

const halt = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
};

async function check(job: FixJob, p: Proposal, attempt: number): Promise<Verdict | null> {
  const changes = applyProposal(p, job.mainFile, job.texts);
  if (!changes) return null;
  job.onPhase?.("checking", attempt);
  const after = await job.checkBuild(changes);
  halt(job.signal);
  return judge(job.target, job.before, after, lineShift(p, job.target, job.mainFile, job.texts, changes));
}

/** The change a built-in rule (a missing package, say) would make for an error, before TeX has checked it. */
export function ruleFor(job: Pick<FixJob, "target" | "mainFile" | "texts" | "files">): Proposal | null {
  const others = Object.entries(job.texts).filter(([path]) => path !== job.mainFile).map(([, text]) => text);
  const target = job.target;
  return ruleFix(target, job.mainFile, job.texts[job.mainFile] ?? "", others)
    ?? tikzLibraryFix(target, job.mainFile, job.texts[job.mainFile] ?? "", others)
    ?? documentFix(target, job.mainFile, job.texts)
    ?? structureFix(target, target.file ? job.texts[target.file] : undefined)
    ?? braceFix(target, target.file ? job.texts[target.file] : undefined)
    ?? missingFileFix(target, target.file ? job.texts[target.file] : undefined, job.files ?? [], job.mainFile, Object.values(job.texts));
}

/** A fix from the built-in rules, if one applies and TeX agrees. */
export async function ruleStep(job: FixJob): Promise<Found | null> {
  const rule = ruleFor(job);
  if (!rule) return null;
  const verdict = await check(job, rule, 0);
  // A new error after it (say, an image file that's missing) is a separate problem: still offer it.
  return verdict && verdict.kind !== "failed" ? { proposal: rule, verdict, replies: 0 } : null;
}

/** Models run one request at a time: a browser model has one GPU context, and a local server is faster that way. */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => {});
  return run;
}

/** Ask the model, check each answer with TeX, and return the best (a checked fix if there is one). */
export async function modelStep(job: FixJob, model: Pick<Model, "chat">): Promise<Found | null> {
  const d = job.target;
  const file = d.file;
  if (!file) return null;
  const ex = structureExcerpt(d, job.texts[file] ?? "") ?? excerpt(job.texts[file] ?? "", d.line ?? 1, BEFORE, AFTER);
  // Packages loaded anywhere the job has text for: the main file and the preamble files it inputs.
  const packages = [...new Set(Object.values(job.texts).flatMap(loadedPackages))];
  let best: Found | null = null;
  let previous: { reply: string; error: string } | undefined;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    job.onPhase?.("thinking", attempt);
    // A second try is asked for more variety: the first answer may have been a copy.
    const temperature = attempt === 1 ? 0.2 : 0.7;
    const reply = await oneAtATime(() => model.chat({ system: SYSTEM_PROMPT, user: userPrompt(d, file, ex, packages, previous), temperature, signal: job.signal }));
    halt(job.signal);
    const parsed = parseReply(reply);
    // Without an explanation from the model, say what the error usually means.
    const fallback = adviceFor(d);
    if (parsed && !parsed.explanation && fallback) parsed.explanation = fallback;
    // Small models often add a \usepackage for a package that is already loaded: drop it.
    const candidates = (parsed ? proposalsFromReply(parsed, file, ex, d.line) : [])
      .map((c) => (c.usePackage && isLoaded(c.usePackage, packages) ? { ...c, usePackage: null } : c))
      .filter((c) => c.usePackage || c.original.length || c.replacement.length)
      // They also add packages "just in case": try the change on its own first, and keep the package only if it's needed.
      .flatMap((c) => (c.usePackage && (c.original.length || c.replacement.length) ? [{ ...c, usePackage: null }, c] : [c]));
    if (!candidates.length) {
      const unchanged = parsed && parsed.fixed.split("\n").every((l) => !l.trim() || ex.lines.some((o) => o.trim() === l.trim()));
      previous = { reply, error: unchanged ? "you wrote the line unchanged, so the error is still there. The line must change" : "it wasn't a corrected version of the line. Write only the corrected line in a ```latex block" };
      continue;
    }
    let last: Verdict | null = null;
    for (const proposal of candidates) {
      const verdict = await check(job, proposal, attempt);
      if (!verdict) continue;
      last = verdict;
      if (!best || RANK[verdict.kind] < RANK[best.verdict.kind]) best = { proposal, verdict, replies: attempt };
      if (verdict.kind === "fixed") break;
    }
    if (best?.verdict.kind === "fixed") break;
    const reported = last && last.kind !== "fixed" ? last.errors[0]?.message : null;
    previous = { reply, error: last ? `with that change TeX reports: ${reported ?? "the same error"}` : "the change could not be applied" };
  }
  return best;
}

// ---- Describing a figure ------------------------------------------------

export interface DescribeJob extends FixJob {
  /** The figure's images, for a model that can see; none to describe a TikZ drawing. */
  images: Blob[];
  /** What the one image shown is, when the figure has others with descriptions of their own. */
  part?: string | null;
  /** The TikZ code that draws the figure, when it's a drawing. */
  drawing: string | null;
  /** The words printed in the figure, from its PDF. */
  words?: string | null;
  /** Told why a reply couldn't be used. */
  onRejected?: (why: string) => void;
}

/**
 * A description for the figure a note is about, from the caption, the sentences that refer
 * to it and its image or drawing code, put where the document class expects it and checked
 * to compile. Null when the model gave nothing usable.
 */
export async function describeStep(job: DescribeJob, model: Pick<Model, "chat">): Promise<Found | null> {
  const d = job.target;
  const file = d.file;
  if (!file || !d.line) return null;
  const source = job.texts[file] ?? "";
  const figure = findFigures(source).find((f) => f.begin === d.line);
  if (!figure) return null;
  const style = descriptionStyle(job.texts[job.mainFile] ?? "");
  const said = mentions(Object.values(job.texts), figure.label);
  let previous: string | undefined;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    job.onPhase?.("thinking", attempt);
    const reply = await oneAtATime(() =>
      model.chat({
        system: DESCRIBE_SYSTEM,
        user: describePrompt(figure, said, { drawing: job.drawing, image: job.images.length > 0, pictures: job.images.length, part: job.part, words: job.words }, previous),
        images: job.images.length ? job.images : undefined,
        // Low, so the model keeps to what it's shown; a second try may vary more.
        temperature: attempt === 1 ? 0.1 : 0.5,
        signal: job.signal,
      }),
    );
    halt(job.signal);
    let text = cleanDescription(reply);
    // Written without seeing the figure: on the last try, sentences guessing its axes go and the
    // rest may stay; before that, the model is asked again.
    if (job.words && !job.images.length && attempt === ATTEMPTS && guessedLayout(text)) text = withoutLayout(text);
    // With the figure's own words to check against, what it states must come from somewhere.
    const evidence = [figure.caption ?? "", ...said, job.words ?? "", ...Object.values(job.texts)].join("\n");
    const why = unusable(text, figure)
      ?? (job.words || job.drawing ? unsupported(text, `${job.words ?? ""}\n${job.drawing ?? ""}\n${evidence}`) : null)
      ?? (job.words && !job.images.length ? guessedLayout(text) : null);
    if (why) {
      previous = why;
      job.onRejected?.(why);
      continue;
    }
    const edit = describeEdit(source, figure, text, style);
    if (!edit) return null;
    const proposal: Proposal = {
      file,
      ...edit,
      usePackage: null,
      explanation: text,
      source: "description",
    };
    const verdict = await check(job, proposal, attempt);
    if (verdict) return { proposal, verdict, replies: attempt };
  }
  return null;
}
