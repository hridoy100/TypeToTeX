// In-app updates from GitHub Releases, through Tauri's updater plugin.
import { api, inDesktopApp } from "./api";
import type { Update } from "@tauri-apps/plugin-updater";

type Phase = "idle" | "checking" | "available" | "downloading" | "ready" | "current" | "error";

class Updater {
  phase = $state<Phase>("idle");
  version = $state<string | null>(null);
  notes = $state<string | null>(null);
  progress = $state(0); // 0..1 while downloading
  error = $state<string | null>(null);
  dismissed = $state(false);
  private update: Update | null = null;
  /** Shows a short message to the user (set by the app). */
  onMessage: ((text: string) => void) | null = null;

  /** Look for a newer release. `quiet` hides "up to date" and errors (the startup check). */
  async check(quiet = false) {
    if (!inDesktopApp || this.phase === "checking" || this.phase === "downloading") return;
    this.phase = "checking";
    this.error = null;
    try {
      const { check } = await import("@tauri-apps/plugin-updater");
      const found = await check();
      if (found) {
        this.update = found;
        this.version = found.version;
        this.notes = found.body ?? null;
        this.dismissed = false;
        this.phase = "available";
      } else {
        this.phase = quiet ? "idle" : "current";
        if (!quiet) this.onMessage?.("You have the latest version of TypeToTeX.");
      }
    } catch (e) {
      this.error = String(e);
      this.phase = quiet ? "idle" : "error";
      if (!quiet) this.onMessage?.("Couldn't check for updates. Try again later.");
    }
  }

  /** Show the update card again after "Later". */
  offer() {
    this.dismissed = false;
  }

  /** Download and install the update, then restart into it. */
  async install() {
    if (!this.update) return;
    this.phase = "downloading";
    this.progress = 0;
    let total = 0, got = 0;
    try {
      // Windows can't replace the model engine's files while it runs.
      await api.engineStop().catch(() => {});
      await this.update.downloadAndInstall((ev) => {
        if (ev.event === "Started") total = ev.data.contentLength ?? 0;
        else if (ev.event === "Progress") { got += ev.data.chunkLength; this.progress = total ? got / total : 0; }
      });
      this.phase = "ready";
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (e) {
      this.error = String(e);
      this.phase = "error";
    }
  }
}

export const updater = new Updater();
