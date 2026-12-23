// Whether the AI features are on: one switch in Settings hides and stops all of them.
import { app } from "../store.svelte";

export const aiOn = () => app.settings.ai.enabled;

/** What finding a fix for an error is called: with AI off, only the built-in rules look for one. */
export const fixName = () => (aiOn() ? "AI Fix" : "Quick Fix");
