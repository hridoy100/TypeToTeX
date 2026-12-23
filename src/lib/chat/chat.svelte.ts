// The chat panel: short conversations with the model about the document at hand. They're kept
// until the project is closed. LaTeX in an answer can go into the document, once TeX agrees.
import { app } from "../store.svelte";
import { loadedPackages, packagesUsed, preambleInputs } from "../ai/fix";
import { mentions } from "../ai/describe";
import { imageOf } from "../ai/figureFiles";
import { canSee, pickAnswerer, pickVisionModel, pickWriter } from "../ai/models";
import { ASK_SYSTEM, aboutHere, askPrompt, checkAnswer, sourceOf, type Source } from "../project/answer";
import { DOUBTED, FIGURE_SYSTEM, SHOWN_SYSTEM, declines, figureAsked, figurePrompt, isShown, spoken, unprinted, type FigureFacts } from "../project/figureAsk";
import { readProject, type Passage, type ProjectMap } from "../project/map";
import { Search } from "../project/search";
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
}

/** What a question is about: chosen by its words, the project, the text at the cursor, nothing, or a figure by its place. */
export type Scope = "auto" | "project" | "here" | "none" | `figure:${string}`;
const placeOf = (p: Passage) => `figure:${p.file}:${p.line}` as const;

type Plan =
  | { kind: "here"; request: string }
  | { kind: "project"; question: string; given: Passage[]; request: string }
  | { kind: "figure"; question: string; figure: Passage; texts: Record<string, string> };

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
  private project = "";

  constructor() {
    this.run.onRetry((download) => void this.answer(download));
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
    this.figures = map.passages.filter((p) => p.kind === "figure").map((p) => ({ scope: placeOf(p), name: p.name, described: !!p.figure?.described }));
    if (this.scope.startsWith("figure:") && !this.figures.some((f) => f.scope === this.scope)) this.scope = "auto";
    return { map, texts };
  }
  async refresh() {
    if (this.project) await this.read().catch(() => {});
  }
  /** Ask about the figure the cursor is in, or the first one. */
  async openFigure() {
    const { map } = await this.read();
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
    const here = scope === "here" || scope === "none" || (scope === "auto" && (context?.selected || aboutHere(question, this.errors.length > 0)));
    if (here) {
      this.plan = { kind: "here", request: withContext(question, context, context ? app.openText(context.path)! : "", this.errors) };
      this.messages.push({ role: "user", text: question, about: context?.label, target: context?.target });
      return this.answer(false);
    }
    const { map, texts } = await this.read();
    const search = new Search(map);
    const earlier = this.messages.filter((m) => m.role === "user").at(-1)?.text ?? "";
    const figures = map.passages.filter((p) => p.kind === "figure");
    const figure = figures.find((p) => placeOf(p) === scope) ?? (scope === "auto" ? figureAsked(question, search.find(question), figures) : null);
    if (figure) {
      this.plan = { kind: "figure", question, figure, texts };
      this.messages.push({ role: "user", text: question, about: figure.name.slice(0, 90), sources: [sourceOf(figure, 1)] });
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
    const links = message.sources?.length ? ` From ${message.sources.map((s) => `${s.name}, ${s.file} line ${s.line}`).join("; ")}.` : "";
    this.announced = `Answer: ${spoken(message.text)}${links}${message.care ? ` Note: ${message.care}` : ""}`;
  }

  private async answerFigure(plan: Extract<Plan, { kind: "figure" }>, download: boolean) {
    const { figure, question, texts } = plan;
    const main = app.mainFile ?? figure.file;
    const { image, words, unreadable } = figure.figure?.graphics.length ? await imageOf(figure.figure, main, texts[main] ?? "", app.filePaths()) : { image: null, words: null, unreadable: null };
    const said = mentions(Object.values(texts), figure.label, 4);
    const settings = $state.snapshot(app.settings.ai);
    let look = image !== null;
    if (image) {
      // Without a model that can see at hand, printed words may still answer it; the download is offered otherwise.
      const eyes = await pickVisionModel(settings);
      const ready = !!eyes && (await canSee(settings, eyes));
      if (!ready && !download && (words || figure.drawing)) look = false;
    }
    const facts: FigureFacts = { image: look, words, said };
    const show = this.shower();
    const user = figurePrompt(figure, question, facts);
    await this.run.use(look ? pickVisionModel : pickAnswerer, async (model, signal) => {
      const reply = await model.chat({ system: FIGURE_SYSTEM, user, images: look && image ? [image] : undefined, temperature: 0, exact: true, maxTokens: 350, signal, onText: (text) => !signal.aborted && text.trim() && show(text) });
      if (signal.aborted) return;
      if (!reply.trim()) throw "The model gave no answer. Try asking in another way.";
      const message = show(reply);
      message.sources = [sourceOf(figure, 1)];
      const read = unprinted(reply, figure, question, facts);
      const notes = [
        !look && !figure.drawing ? `Answered without seeing the picture${unreadable ? ` (${unreadable} can't be opened here)` : ""}, from its caption, the text about it${words ? " and the words printed in it" : ""}.` : "",
        read.length ? `${read.join(", ")} ${read.length === 1 ? "isn't" : "aren't"} printed in the figure or in the text about it: ${look ? "read off the picture, so only approximate" : "check it"}.` : "",
      ].filter(Boolean);
      const finish = (...first: string[]) => {
        message.care = [...first, ...notes].join(" ") || undefined;
        this.finish(message, reply);
      };
      if (!look || !image || declines(reply)) return finish();
      // Asked whether the figure has the answer at all, a small model admits what it doesn't when it answers.
      message.care = ["Not checked yet: the model is taking a second look at the figure.", ...notes].join(" ");
      this.checking = true;
      const said = await model.chat({ system: SHOWN_SYSTEM, user, images: [image], temperature: 0, exact: true, maxTokens: 60, signal }).catch(() => null).finally(() => (this.checking = false));
      if (said !== null && !signal.aborted) return finish(...(isShown(said) ? [] : [DOUBTED]));
      // Stopped or failed: the answer stays, unless the conversation has moved on.
      if (this.messages.at(-1) === message) finish("This answer wasn't checked against the figure a second time.");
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
