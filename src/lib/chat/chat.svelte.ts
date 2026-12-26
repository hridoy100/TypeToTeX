// The chat panel: short conversations with the model about the document at hand. They're kept
// until the project is closed. LaTeX in an answer can go into the document, once TeX agrees.
import { app } from "../store.svelte";
import { loadedPackages, packagesUsed, preambleInputs } from "../ai/fix";
import { mentions, plainText } from "../ai/describe";
import { drawnPicture, fileOf, picturesOf, wordsIn } from "../ai/figureFiles";
import { pictureColours } from "../ai/images";
import { namesColour } from "../project/figureLook";
import { canSee, pickAnswerer, pickVisionModel, pickWriter } from "../ai/models";
import { ASK_SYSTEM, aboutHere, askPrompt, checkAnswer, sourceOf, type Source } from "../project/answer";
import {
  DOUBTED, FIGURE_SYSTEM, NO_TABLE, SHOWN_SYSTEM, TABLE_SYSTEM, TELL_SYSTEM, asMarkdown, asksOfFigure, declines, figureAsked, figureNamed, figurePrompt, followsUp, isShown, leansOn,
  extremes, lookReport, lookSystem, markdownTable, mixedUp, spoken, taskOf, unprinted, type Exchange, type FigureFacts,
} from "../project/figureAsk";
import { readProject, type Passage, type ProjectMap } from "../project/map";
import { Search } from "../project/search";
import { viewKind } from "../paths";
import { ModelRun } from "../ai/run.svelte";
import { ENDLESS } from "../tex/problems";
import { newErrors } from "../newErrors";
import { insertAt } from "../pictures/reading";
import { withPackages } from "../tables/preview";
import { packagesFor } from "../tables/table";
import { CHAT_SYSTEM, contextOf, fragment, locate, recent, replaceIn, withContext, type Context, type Target } from "./chat";

export interface Message {
  role: "user" | "assistant";
  text: string;
  /** What a question was sent with, in words. */
  about?: string;
  target?: Target | null;
  /** The places an answer rests on, or for a question the places that seem to fit it. */
  sources?: Source[];
  /** What to be careful about in an answer. */
  care?: string;
  /** The figure a question is about, for the ones that follow it. */
  figure?: string;
}

/** What a question is about: chosen by its words, the project, the text at the cursor, nothing, or a figure by its place. */
export type Scope = "auto" | "project" | "here" | "none" | `figure:${string}`;
const placeOf = (p: Passage) => `figure:${p.file}:${p.line}` as const;

/** A picture file of the project by itself, to ask about like a figure. */
const pictureFile = (file: string): Passage => ({
  kind: "figure", file, line: 1, end: 1, name: `Picture ${file}`, section: "", text: "", refers: [], label: null,
  figure: { env: "", begin: 1, end: 1, caption: null, captionEnd: null, label: null, described: true, graphics: [{ line: 1, path: file, alt: true, caption: null }], inputs: [], tikz: null },
});

type Plan =
  | { kind: "here"; request: string }
  | { kind: "project"; question: string; given: Passage[]; request: string }
  | { kind: "figure"; question: string; figure: Passage; texts: Record<string, string> };

/** Where a source is, in words. */
export const placeIn = (s: Source) => (viewKind(s.file) ? s.file : `${s.file}, line ${s.line}`);

/** An answer with what to be careful about, to read aloud. */
export const withCare = (m: Message) => (m.care ? `${m.text}\n\nNote: ${m.care}` : m.text);

class Chat {
  messages = $state<Message[]>([]);
  draft = $state("");
  scope = $state<Scope>("auto");
  /** The project's figures, to ask about one. */
  figures = $state.raw<Array<{ scope: Scope; name: string; described: boolean }>>([]);
  /** The finished answer in plain words, for screen readers. */
  announced = $state("");
  /** Bumped to show the panel and put the cursor in its box. */
  asks = $state(0);
  /** The code being tried in the document, and what TeX said against it. */
  trying = $state<string | null>(null);
  trouble = $state.raw<{ key: string; message: string; force: (() => Promise<void>) | null } | null>(null);
  run = new ModelRun();
  /** The answer is there, and the model is taking a second look at the figure. */
  checking = $state(false);
  /** TeX is typesetting a drawing for the model to look at. */
  drawing = $state(false);
  private project = "";

  constructor() {
    this.run.onRetry((download) => void this.answer(download));
  }

  /** The figure chosen to ask about, by name. */
  get aboutFigure(): string {
    return this.figures.find((f) => f.scope === this.scope)?.name ?? "";
  }
  get errors() {
    return app.outcome?.diagnostics.filter((d) => d.severity === "error") ?? [];
  }
  /** What the next message is sent with. */
  get context(): Context | null {
    const path = app.active;
    const text = path ? app.openText(path) : undefined;
    return this.scope !== "none" && path && text !== undefined ? contextOf(path, text, app.selection.from, app.selection.to) : null;
  }
  /** Forget the conversation when another project is opened. */
  watch(project: string) {
    if (project === this.project) return;
    this.project = project;
    this.scope = "auto";
    this.figures = [];
    this.clear();
  }

  open(scope?: Scope) {
    if (scope) this.scope = scope;
    this.asks++;
  }

  /** The project as it is now, unsaved changes included. */
  private async read(): Promise<{ map: ProjectMap; texts: Record<string, string> }> {
    const texts: Record<string, string> = {};
    for (const f of app.filePaths()) if (/\.(?:tex|bib|tikz)$/i.test(f)) texts[f] = await app.textOf(f).catch(() => "");
    const map = readProject(texts, app.mainFile);
    // A picture opened from the file tree may not be in the document at all.
    const picture = /^figure:(.+):1$/.exec(this.scope)?.[1];
    if (picture && viewKind(picture) && app.filePaths().includes(picture)) map.passages.push(pictureFile(picture));
    this.figures = map.passages.filter((p) => p.kind === "figure").map((p) => ({ scope: placeOf(p), name: p.name, described: !!p.figure?.described }));
    if (this.scope.startsWith("figure:") && !this.figures.some((f) => f.scope === this.scope)) this.scope = "auto";
    return { map, texts };
  }
  async refresh() {
    if (this.project) await this.read().catch(() => {});
  }
  /** Ask about the picture that's open, the figure the cursor is in, or the first one. */
  async openFigure() {
    const open = app.active && viewKind(app.active) ? app.active : null;
    const { map, texts } = await this.read();
    if (open) {
      const main = app.mainFile ?? "";
      const files = app.filePaths();
      const used = map.passages.find((p) => p.figure?.graphics.some((g) => fileOf(g, main, texts[main] ?? "", files) === open));
      return this.open(placeOf(used ?? pictureFile(open)));
    }
    const own = map.passages.filter((p) => p.kind === "figure");
    const line = app.active ? (app.openText(app.active) ?? "").slice(0, app.selection.from).split("\n").length : 0;
    const here = own.find((p) => p.file === app.active && p.line <= line && p.end >= line) ?? own[0];
    if (here) this.open(placeOf(here));
    else app.notify("This project has no figures.");
  }

  async send(question = this.draft) {
    question = question.trim();
    if (!question || this.run.busy) return;
    // A question that got no answer makes way for this one.
    if (this.messages.at(-1)?.role === "user") this.messages.pop();
    const { context, scope } = this;
    this.draft = this.announced = "";
    this.trouble = null;
    // "And the blue line?" goes on about the figure of the question before.
    const last = this.messages.filter((m) => m.role === "user").at(-1)?.figure;
    const follows = scope === "auto" && !context?.selected && !!last && followsUp(question);
    const here = !follows && (scope === "here" || scope === "none" || (scope === "auto" && (context?.selected || (!asksOfFigure(question) && aboutHere(question, this.errors.length > 0)))));
    if (here) {
      this.plan = { kind: "here", request: withContext(question, context, context ? app.openText(context.path)! : "", this.errors) };
      this.messages.push({ role: "user", text: question, about: context?.label, target: context?.target });
      return this.answer(false);
    }
    const { map, texts } = await this.read();
    const search = new Search(map);
    const earlier = this.messages.filter((m) => m.role === "user").at(-1)?.text ?? "";
    const figures = map.passages.filter((p) => p.kind === "figure");
    const figure = figures.find((p) => placeOf(p) === scope) ?? (follows ? figureNamed(question, figures) ?? figures.find((p) => placeOf(p) === last) : null) ?? (scope === "auto" ? figureAsked(question, search.find(question), figures) : null);
    if (figure) {
      this.plan = { kind: "figure", question, figure, texts };
      this.messages.push({ role: "user", text: question, about: figure.name.slice(0, 90), sources: [sourceOf(figure, 1)], figure: placeOf(figure) });
      return this.answer(false);
    }
    const given = search.gather(question, earlier);
    if (!given.length) {
      this.messages.push({ role: "user", text: question, about: "your project" });
      const none = "I found nothing about that in your project. Try other words, or choose “Around the cursor” or “Nothing” below for a general question.";
      this.messages.push({ role: "assistant", text: none });
      this.announced = none;
      return;
    }
    this.plan = { kind: "project", question, given, request: askPrompt(question, given) };
    this.messages.push({ role: "user", text: question, about: `${given.length} ${given.length === 1 ? "place" : "places"} in your project`, sources: given.map((p, i) => sourceOf(p, i + 1)) });
    await this.answer(false);
  }
  /** The last question as the model gets it. */
  private plan: Plan = { kind: "here", request: "" };

  /** An answer from the project's places, linked to them and checked against them. */
  private finish(message: Message, reply: string) {
    const { plan } = this;
    if (plan.kind === "project") {
      const checked = checkAnswer(reply, plan.question, plan.given);
      message.text = checked.text;
      message.sources = checked.sources;
      if (checked.unbacked.length) message.care = `${checked.unbacked.join(", ")} ${checked.unbacked.length === 1 ? "isn't" : "aren't"} in the places this answer comes from, so it may be calculated or wrong. Check it.`;
      else if (!checked.absent && !checked.sources.length) message.care = "This answer couldn't be matched to a place in your project. Check it.";
    } else message.text = reply;
    const links = message.sources?.length ? ` From ${message.sources.map((s) => `${s.name}, ${placeIn(s)}`).join("; ")}.` : "";
    this.announced = `Answer: ${spoken(message.text)}${links}${message.care ? ` Note: ${message.care}` : ""}`;
  }

  /** What was said about the same figure just before, for a question that goes on from it. */
  private earlier(figure: string): Exchange[] {
    const out: Exchange[] = [];
    // The question being answered is the last message.
    for (let i = this.messages.length - 3; i >= 0 && out.length < 3; i -= 2) {
      const [q, a] = [this.messages[i], this.messages[i + 1]];
      if (q.role !== "user" || a.role !== "assistant" || q.figure !== figure) break;
      out.unshift({ question: q.text.slice(0, 300), answer: a.text.slice(0, markdownTable(a.text) ? 1200 : 400) });
    }
    return out;
  }

  private async answerFigure(plan: Extract<Plan, { kind: "figure" }>, download: boolean) {
    const { figure, question, texts } = plan;
    const task = taskOf(question);
    const main = app.mainFile ?? figure.file;
    const mainText = texts[main] ?? "";
    const { pictures, more, unreadable } = await picturesOf(figure.figure?.graphics ?? [], main, mainText, app.filePaths());
    const said = mentions(Object.values(texts), figure.label, 4);
    const earlier = this.earlier(placeOf(figure));
    // Without a model that can see at hand, printed words or the drawing's code may still
    // answer it; the download is offered otherwise.
    const settings = $state.snapshot(app.settings.ai);
    const eyes = await pickVisionModel(settings);
    const sighted = !!eyes && (await canSee(settings, eyes));
    const source = pictures.length ? null : figure.drawing ?? (unreadable && `\\includegraphics{${unreadable}}`);
    const look = sighted || (pictures.length > 0 && (download || task === "looks" || !(wordsIn(pictures) || figure.drawing)));
    const show = this.shower();
    await this.run.use(look ? pickVisionModel : pickAnswerer, async (model, signal) => {
      // A drawing, or a file the browser can't open, is shown to the model as TeX prints it.
      let shown = look ? pictures : [];
      if (look && source) {
        this.drawing = true;
        const drawn = await drawnPicture(source, main, mainText).finally(() => (this.drawing = false));
        if (signal.aborted) return;
        if (drawn) shown = [drawn];
      }
      const seen = shown.length > 0;
      const words = wordsIn(seen ? shown : pictures);
      const checked = (seen ? shown : pictures).filter((p) => p.problems);
      const several = shown.length > 1;
      const problems = checked.length ? checked.flatMap((p) => p.problems!.map((x) => (several ? `In picture ${shown.indexOf(p) + 1}: ${x}` : x))) : null;
      // Only when each picture could be measured is there nothing left to ask about that.
      const measured = problems !== null && checked.length === shown.length;
      // Small models take a colour for missing when only the name of its line is printed.
      const colours = seen && (task === "looks" || namesColour(question)) ? [...new Set((await Promise.all(shown.map((p) => pictureColours(p.image).catch(() => [])))).flat())] : undefined;
      const facts: FigureFacts = { image: seen, words, said, earlier, parts: several ? shown.map((p) => `${p.path}${p.caption ? `: ${plainText(p.caption)}` : ""}`) : undefined, problems: task === "looks" ? problems : null, colours };
      const user = figurePrompt(figure, question, facts);
      // An answer given before would sway the second look, and so does a question that isn't needed to understand this one.
      const again = figurePrompt(figure, question, { ...facts, earlier: leansOn(question) ? earlier.map((e) => ({ question: e.question })) : [] });
      const images = seen ? shown.map((p) => p.image) : undefined;
      const system = { table: TABLE_SYSTEM, looks: lookSystem(measured), describe: TELL_SYSTEM, answer: FIGURE_SYSTEM }[task];

      const unseen = !seen && !figure.drawing ? `Answered without seeing the picture${unreadable ? ` (${unreadable} can't be opened here)` : ""}, from its caption, the text about it${words ? " and the words printed in it" : ""}.` : "";
      const left = seen && more ? `This figure has ${shown.length + more} pictures, and only the first ${shown.length} were looked at.` : "";
      const finish = (reply: string, ...notes: string[]) => {
        const message = show(reply);
        message.sources = [sourceOf(figure, 1)];
        message.care = [...notes, unseen, left].filter(Boolean).join(" ") || undefined;
        this.finish(message, reply);
      };

      if (task === "looks" && !seen) return finish(problems === null ? "The model can't see this figure, so it can't check how it looks." : lookReport(problems, "- Nothing: it can't see this figure."));

      const reply = await model.chat({ system, user, images, temperature: 0, exact: true, maxTokens: { table: 900, looks: 350, describe: 450, answer: 350 }[task], signal, onText: (text) => !signal.aborted && text.trim() && show(text) });
      if (signal.aborted) return;
      if (!reply.trim()) throw "The model gave no answer. Try asking in another way.";
      const read = (text: string) => unprinted(text, figure, question, facts);
      const place = seen ? "read off the picture, so only approximate" : "check them";

      if (task === "looks") return finish(lookReport(problems, reply), "The model can miss problems, or see some that aren't there. Before you submit the figure, ask someone who can see it.");
      if (task === "table") {
        const table = markdownTable(reply);
        if (!table) return finish(NO_TABLE);
        const worked = extremes(table);
        const text = `${asMarkdown(table)}${worked.length ? `\n\nWorked out from this table:\n${worked.map((f) => `- ${f}`).join("\n")}` : ""}`;
        return finish(text,
          mixedUp(table) ? "Some rows have the same name, so the model may have mixed up the lines of the chart." : "",
          read(reply).length ? `Values that aren't printed in the figure were ${seen ? "read off the picture, so take them as approximate" : "worked out by the model: check them"}.` : "");
      }

      const numbers = read(reply);
      const note = numbers.length ? `${numbers.join(", ")} ${numbers.length === 1 ? "isn't" : "aren't"} printed in the figure or in the text about it: ${place}.` : "";
      if (!seen || task === "describe" || declines(reply)) return finish(reply, note);
      // Asked whether the figure has the answer at all, a small model admits what it doesn't when it answers.
      const message = show(reply);
      message.sources = [sourceOf(figure, 1)];
      message.care = ["Not checked yet: the model is taking a second look at the figure.", note, left].filter(Boolean).join(" ");
      this.checking = true;
      const verdict = await model.chat({ system: SHOWN_SYSTEM, user: again, images, temperature: 0, exact: true, maxTokens: 60, signal }).catch(() => null).finally(() => (this.checking = false));
      if (verdict !== null && !signal.aborted) return finish(reply, isShown(verdict) ? "" : DOUBTED, note);
      // Stopped or failed: the answer stays, unless the conversation has moved on.
      if (this.messages.at(-1) === message) finish(reply, "This answer wasn't checked against the figure a second time.", note);
    }, download);
    if (this.run.phase === "failed" && this.messages.at(-1)?.role === "assistant") this.messages.pop();
  }

  /** Puts an answer into the conversation as it comes. */
  private shower() {
    let message: Message | null = null;
    return (text: string): Message => {
      if (!message) {
        this.messages.push({ role: "assistant", text: "", target: this.messages.at(-1)!.target });
        message = this.messages.at(-1)!;
      }
      message.text = text;
      return message;
    };
  }

  private async answer(download: boolean) {
    if (this.messages.at(-1)?.role !== "user") return;
    const { plan } = this;
    if (plan.kind === "figure") return this.answerFigure(plan, download);
    const project = plan.kind === "project";
    // Source numbers of earlier answers mean other places now.
    const history = recent(this.messages.slice(0, -1).map((m) => ({ role: m.role, content: m.text.replace(/\s*\[\d+\]/g, "") })), project ? 900 : undefined);
    const show = this.shower();
    await this.run.use(project ? pickAnswerer : pickWriter, async (model, signal) => {
      const reply = await model.chat({
        system: project ? ASK_SYSTEM : CHAT_SYSTEM, user: plan.request, history, temperature: project ? 0 : 0.2, exact: true, maxTokens: project ? 400 : 1000, signal,
        onText: (text) => {
          if (!signal.aborted && text.trim()) show(text);
        },
      });
      if (signal.aborted) return;
      if (!reply.trim()) throw "The model gave no answer. Try asking in another way.";
      this.finish(show(reply), reply);
    }, download);
    // An answer that broke off with an error: the question can be asked again.
    if (this.run.phase === "failed" && this.messages.at(-1)?.role === "assistant") this.messages.pop();
  }

  /** Put code from an answer in place of the text the question was about, or at the cursor. */
  async use(key: string, code: string, target: Target | null) {
    if (this.trying) return;
    this.trying = key;
    this.trouble = null;
    const stop = (message: string) => void (this.trouble = { key, message, force: null });
    try {
      const path = target?.path ?? app.active;
      if (!path) return;
      const source = await app.textOf(path);
      const { text, packages } = path.endsWith(".tex") ? fragment(code) : { text: code, packages: [] };
      if (!text.trim()) return stop("There's nothing in it to put into the document.");
      const changes: Record<string, string> = {};
      const seen: Record<string, string> = { [path]: source };
      let line: number;
      if (target) {
        const at = locate(source, target);
        if (!at) return stop("The text you asked about has changed since. Select it and ask again.");
        changes[path] = replaceIn(source, at, text);
        line = source.slice(0, at.from).split("\n").length;
      } else if (/\n|\\begin|\\\[/.test(text) || path.endsWith(".bib")) {
        const put = insertAt(source, app.selection.to, text, true);
        changes[path] = put.source;
        line = put.line;
      } else {
        const at = app.selection.to;
        changes[path] = source.slice(0, at) + text + source.slice(at);
        line = source.slice(0, at).split("\n").length;
      }

      const main = app.mainFile;
      if (main && path.endsWith(".tex")) {
        const texts = app.openTexts();
        texts[main] ??= await app.textOf(main);
        texts[path] ??= source;
        seen[main] = texts[main];
        const loaded = loadedPackages(texts[main]);
        for (const p of preambleInputs(texts[main])) loaded.push(...loadedPackages(await app.textOf(p).catch(() => "")));
        const base = changes[main] ?? texts[main];
        const needed = [...new Set([...packages, ...packagesFor(text), ...packagesUsed(text)])];
        const grown = withPackages(base, needed, loaded);
        if (grown !== null && grown !== base) {
          changes[main] = grown;
          if (path === main) line += grown.split("\n").length - base.split("\n").length;
        }
        const errors = await newErrors(main, texts, changes);
        if (errors.length) {
          if (errors[0].message === ENDLESS) return stop(ENDLESS);
          this.trouble = {
            key,
            message: `With this, TeX reports: ${errors[0].message}`,
            force: async () => {
              if (await this.unchanged(seen)) await this.apply(changes, path, line);
              else stop("The document has changed since. Try again.");
            },
          };
          return;
        }
      }
      if (!(await this.unchanged(seen))) return stop("The document changed meanwhile. Try again.");
      await this.apply(changes, path, line);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      stop(why === "cancelled" ? "The check was stopped by another compile. Try again." : why);
    } finally {
      this.trying = null;
    }
  }
  private async unchanged(seen: Record<string, string>) {
    for (const [path, text] of Object.entries(seen)) if ((await app.textOf(path)) !== text) return false;
    return true;
  }
  private async apply(changes: Record<string, string>, path: string, line: number) {
    this.trouble = null;
    await app.applyChanges(changes, { path, line });
  }

  clear() {
    this.run.stop();
    this.messages = [];
    this.announced = "";
    this.trouble = null;
  }
}

export const chat = new Chat();
