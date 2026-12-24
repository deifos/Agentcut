// The one command people run for Agentcut: the local helper (packages/agentcut).
export const STUDIO_COMMAND = "npx -y agentcut";
/** The page is in the Agentcut desktop app (packages/desktop), which runs and updates the helper itself. */
export const IN_DESKTOP_APP = typeof navigator !== "undefined" && /\bAgentcut\/\d/.test(navigator.userAgent);
/** How to get a newer helper, as a sentence. */
export const UPDATE_HELPER = IN_DESKTOP_APP
  ? "Update Agentcut: right-click its icon near the clock and choose Check for updates. If Agentcut also runs in a terminal, stop that one."
  : `Stop it (Ctrl+C) and run: ${STUDIO_COMMAND}@latest`;
/** Optional: let Claude read the user's own app repo (remembered for the next runs). */
export const STUDIO_ADD_DIR_EXAMPLE = `${STUDIO_COMMAND} --add-dir "path/to/your-app"`;

export const REPO_URL = "https://github.com/deifos/Agentcut";
