// When the user's own agent (see ./connect.ts) calls an Agentcut tool, start what the tool needs:
// the helper in the background, and the studio page in the browser. In the desktop app both are the app.
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getConfig } from "../config.js";
import { desktopApp } from "../desktop.js";
import { debugLog } from "../log.js";
import { agentHome } from "./connect.js";
import { STUDIO_APP_URL } from "./urls.js";
import { openWebUrl } from "./reveal.js";
import { MCP_ENTRY } from "./workspace.js";

export const autostartEnabled = () => process.env.AGENTCUT_AUTOSTART === "1";

const HELPER_WAIT_MS = 40_000;
const PAGE_WAIT_MS = 75_000;
/** A tab that was already open reconnects by itself: give it a moment before opening another. */
const RECONNECT_WAIT_MS = 5_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface BridgeStatus {
  studio?: boolean;
  connected?: boolean;
}

async function bridgeStatus(): Promise<BridgeStatus | null> {
  try {
    const response = await fetch(`${getConfig().bridgeBaseUrl}/status`, { signal: AbortSignal.timeout(3_000) });
    return response.ok ? ((await response.json()) as BridgeStatus) : null;
  } catch {
    return null;
  }
}

/**
 * The agent's session settings must not reach the agents the helper starts itself. An agent inside another
 * Electron app may pass on ELECTRON_RUN_AS_NODE, and our app wouldn't start with it.
 */
export function helperEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const own = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_AGENT_SDK_VERSION|CLAUDE_CODE_(CHILD|SESSION|MESSAGING|ENTRYPOINT|EXECPATH|TASK_LIST|SSE_PORT|STARTER)\w*|CODEX_(SANDBOX|THREAD)\w*|AGENTCUT_(AUTOSTART|PROJECT|WORKSPACE)|ELECTRON_\w+)$/;
  return Object.fromEntries(Object.entries(env).filter(([key]) => !own.test(key)));
}

let starting: Promise<boolean> | null = null;

/** Resolves to true when this call started the helper. */
export function ensureHelper(): Promise<boolean> {
  return (starting ??= startHelper().finally(() => { starting = null; }));
}

async function startHelper() {
  if ((await bridgeStatus())?.studio) return false;
  mkdirSync(agentHome(), { recursive: true });
  const log = join(agentHome(), "helper.log");
  const out = openSync(log, "w");
  let exit: string | null = null;
  try {
    const [command, args] = desktopApp
      ? [desktopApp.exe, ["--background"]]
      : [process.execPath, [join(MCP_ENTRY, "..", "studio", "cli.js"), "--background"]];
    const child = spawn(command, args, {
      cwd: homedir(),
      detached: true,
      windowsHide: true,
      stdio: ["ignore", out, out],
      env: helperEnv(),
    });
    child.on("error", (error) => { exit = error.message; });
    // An app that already runs answers for this one, which then exits at once.
    child.on("exit", (code) => { if (!desktopApp || code) exit ??= `It exited with code ${code}.`; });
    child.unref();
  } finally {
    closeSync(out);
  }
  debugLog("starting the helper for an outside agent");
  const deadline = Date.now() + HELPER_WAIT_MS;
  while (Date.now() < deadline) {
    await pause(300);
    // Another agent's session may have started it at the same time: any running helper will do.
    if ((await bridgeStatus())?.studio) return true;
    if (exit) break;
  }
  let detail = "";
  try {
    detail = readFileSync(log, "utf8").trim().slice(-600);
  } catch {}
  throw new Error(`Agentcut couldn't start. ${detail || exit || "It took too long."}`);
}

export function studioUrl(project?: string) {
  const url = new URL("/studio", process.env.AGENTCUT_EDITOR_ORIGIN || STUDIO_APP_URL);
  if (project) url.searchParams.set("project", project);
  const { port } = getConfig();
  if (port !== 32118) url.searchParams.set("helperPort", String(port));
  return url.href;
}

async function waitForPage(ms: number) {
  const deadline = Date.now() + ms;
  do {
    if ((await bridgeStatus())?.connected) return true;
    await pause(400);
  } while (Date.now() < deadline);
  return false;
}

let opening: Promise<void> | null = null;

/** Show the app's window, on this project if the window isn't open yet. */
async function showApp(exe: string, project?: string) {
  const child = spawn(exe, ["--show", ...(project ? [`--project=${project}`] : [])], {
    cwd: homedir(), detached: true, stdio: "ignore", env: helperEnv(),
  });
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", () => { child.unref(); resolve(); });
  });
}

/**
 * Open the studio in the app or the user's browser unless a page is already connected. With `reveal` the
 * app's window also comes to the front: closing it only hides it.
 */
export async function ensurePage(project?: string, reveal = false) {
  const started = await ensureHelper();
  if (await waitForPage(started && !desktopApp ? RECONNECT_WAIT_MS : 0)) {
    if (reveal && desktopApp && process.env.AGENTCUT_NO_OPEN !== "1") await showApp(desktopApp.exe, project).catch(() => {});
    return;
  }
  await (opening ??= openPage(project).finally(() => { opening = null; }));
}

async function openPage(project?: string) {
  const url = studioUrl(project);
  if (process.env.AGENTCUT_NO_OPEN !== "1") {
    try {
      if (desktopApp) await showApp(desktopApp.exe, project);
      else await openWebUrl(url);
    } catch (error) {
      debugLog(`could not open the studio: ${(error as Error).message}`);
    }
  }
  if (await waitForPage(PAGE_WAIT_MS)) return;
  if (desktopApp) throw new Error("Agentcut is running, but its window didn't connect. Ask the user to open Agentcut and check their internet connection, and then try again.");
  throw new Error(
    `Agentcut is running, but its page didn't connect. Ask the user to open ${url} in Chrome, click Allow if Chrome asks about devices on the local network, and then try again.`,
  );
}
