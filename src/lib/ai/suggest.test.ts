import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AI } from "./settings";
import { CURSOR, cleanSuggestion, suggestPrompt, suggestText } from "./suggest";

const ctx = (prefix: string, suffix = "") => ({ prefix, suffix });

describe("cleanSuggestion", () => {
  it("keeps a plain continuation", () => {
    expect(cleanSuggestion("reduces latency by half.", ctx("Our scheduler "))).toBe("reduces latency by half.");
  });

  it("drops a repeated line and an echoed document", () => {
    expect(cleanSuggestion("Our scheduler reduces latency.", ctx("Intro.\nOur scheduler "))).toBe("reduces latency.");
    expect(cleanSuggestion(`Our scheduler ${CURSOR}reduces latency.`, ctx("Our scheduler "))).toBe("reduces latency.");
  });

  it("keeps one line, without fences or quotes", () => {
    expect(cleanSuggestion("```\nreduces latency.\nMore text\n```", ctx("It "))).toBe("reduces latency.");
    expect(cleanSuggestion('"reduces latency."', ctx("It "))).toBe("reduces latency.");
  });

  it("doesn't close what's already closed after the cursor", () => {
    expect(cleanSuggestion("Related Work}", ctx("\\section{", "}"))).toBe("Related Work");
    expect(cleanSuggestion("x^2 + y^2$", ctx("where $", "$"))).toBe("x^2 + y^2");
  });

  it("gives nothing for empty, punctuation-only or present text", () => {
    expect(cleanSuggestion("  ", ctx("It "))).toBeNull();
    expect(cleanSuggestion("...", ctx("It "))).toBeNull();
    expect(cleanSuggestion("the end", ctx("It is ", "the end of it"))).toBeNull();
  });

  it("shortens a long reply at a sentence end", () => {
    const long = "is fast. " + "word ".repeat(40);
    expect(cleanSuggestion(long, ctx("It "))).toBe("is fast.");
  });
});

describe("what the document doesn't back up", () => {
  it("ends before a number that isn't in the text", () => {
    expect(cleanSuggestion("reduces cold-start latency by up to 75\\% compared to others.", ctx("It "))).toBe("reduces cold-start latency");
    expect(cleanSuggestion("reduces latency by $50\\%$.", ctx("It "))).toBe("reduces latency");
    expect(cleanSuggestion("reduces latency by 40\\% on average.", ctx("A 40\\% gain. It "))).toBe("reduces latency by 40\\% on average.");
    expect(cleanSuggestion("5 of them", ctx("It has "))).toBeNull();
  });
  it("drops citations and labels nobody defined", () => {
    expect(cleanSuggestion("was studied before~\\cite{fake2020}.", ctx("It "))).toBe("was studied before.");
    expect(cleanSuggestion("was studied before~\\cite{real}.", ctx("See \\cite{real}. It "))).toBe("was studied before~\\cite{real}.");
    expect(cleanSuggestion("is faster, as shown in Table~\\ref{tab:fake}.", ctx("It "))).toBe("is faster, as shown");
  });
  it("keeps to one sentence, and doesn't repeat the last word", () => {
    expect(cleanSuggestion("is fast, e.g. In vitro. Another one", ctx("It "))).toBe("is fast, e.g. In vitro.");
    expect(cleanSuggestion("First, it needs data.", ctx("Two limits. First, "))).toBe("it needs data.");
  });
});

describe("suggestText", () => {
  it("shows the sentence as it comes, only ever growing", async () => {
    const parts = "reduces cold-start latency by up to 75\\% in all tests. More text follows".match(/\S+\s*/g)!;
    vi.stubGlobal("fetch", async (url: string, init?: { signal?: AbortSignal }) => {
      if (url.endsWith("/models")) return Response.json({ data: [{ id: DEFAULT_AI.serverModel }] });
      if (url.endsWith("/api/version")) return new Response("", { status: 404 });
      const e = new TextEncoder();
      const body = new ReadableStream({
        async start(c) {
          for (const p of parts) {
            if (init?.signal?.aborted) return c.error(new DOMException("Stopped", "AbortError"));
            c.enqueue(e.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`));
            await new Promise((r) => setTimeout(r, 1));
          }
          c.close();
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    });
    const seen: string[] = [];
    const out = await suggestText(ctx("Our scheduler "), new AbortController().signal, { ...DEFAULT_AI, provider: "server", serverUrl: "http://localhost:9/v1" }, (t) => seen.push(t));
    vi.unstubAllGlobals();
    expect(out).toBe("reduces cold-start latency");
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every((t, i) => !i || t.startsWith(seen[i - 1]))).toBe(true);
    expect(seen.join(" ")).not.toMatch(/75|\bby\b/);
  });
});

describe("suggestPrompt", () => {
  it("marks the cursor", () => {
    expect(suggestPrompt(ctx("a b ", " c"))).toBe(`a b ${CURSOR} c`);
  });
});
