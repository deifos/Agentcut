import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * The Agentcut app this package ships in, or null for `npx agentcut`. The app's build writes desktop.json
 * next to package.json (packages/desktop/scripts/stage.mjs), so every process started from here knows,
 * also the ones the user's own agent starts.
 */
export const desktopApp: { exe: string } | null = (() => {
  try {
    const { exe } = JSON.parse(readFileSync(join(packageRoot, "desktop.json"), "utf8")) as { exe?: unknown };
    return typeof exe === "string" ? { exe: resolve(packageRoot, exe) } : null;
  } catch {
    return null;
  }
})();

/** Logs and captured frames. Not inside an installed app: updates replace it, and macOS signs it. */
export const SCRATCH_DIR = desktopApp ? join(homedir(), ".agentcut", "scratch") : join(packageRoot, ".tmp");
