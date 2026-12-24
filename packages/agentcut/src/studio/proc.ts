import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from "node:child_process";

import { existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { desktopApp } from "../desktop.js";

const isWindows = process.platform === "win32";

/** The app brings its own Node.js: installs and renders use that one, not an old one on the user's PATH. */
export function ownNodeEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return desktopApp ? { ...env, PATH: [dirname(process.execPath), env.PATH].join(delimiter) } : env;
}
export function resolveNpm(command: "npm" | "npx") {
  const ours = desktopApp && join(dirname(process.execPath), isWindows ? `${command}.cmd` : command);
  return ours && existsSync(ours) ? ours : resolveCommand(command);
}

/** Resolve a command on PATH (`where` on Windows, `which` elsewhere). */
export function resolveCommand(command: string): string | null {
  try {
    const result = spawnSync(isWindows ? "where" : "which", [command], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 8_000,
    });
    if (result.status !== 0) return null;
    const lines = result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!isWindows) return lines[0] ?? null;
    // Prefer a real executable, then .cmd shims.
    return (
      lines.find((line) => /\.exe$/i.test(line)) ??
      lines.find((line) => /\.(cmd|bat)$/i.test(line)) ??
      lines[0] ??
      null
    );
  } catch {
    return null;
  }
}

function quoteForCmd(arg: string) {
  // Arguments are never user text (prompts go through stdin), but paths can
  // contain spaces. cmd.exe: wrap in quotes, double any embedded quotes.
  if (arg === "") return '""';
  if (!/[\s"&|<>^()%!]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '""')}"`;
}

/**
 * Spawn a command without a shell when possible. Windows .cmd/.bat shims need
 * cmd.exe, so their arguments are quoted explicitly.
 */
export function spawnCommand(
  resolved: string,
  args: string[],
  options: SpawnOptions,
): ChildProcess {
  if (isWindows && /\.(cmd|bat)$/i.test(resolved)) {
    const line = [quoteForCmd(resolved), ...args.map(quoteForCmd)].join(" ");
    return spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"${line}"`], {
      ...options,
      windowsVerbatimArguments: true,
      windowsHide: true,
    });
  }
  return spawn(resolved, args, { ...options, shell: false, windowsHide: true });
}

/** Kill a process and its children. */
export function killTree(child: ChildProcess) {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (isWindows) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
    return;
  }
  const signal = (name: NodeJS.Signals) => {
    try {
      process.kill(-child.pid!, name);
    } catch {
      child.kill(name);
    }
  };
  signal("SIGTERM");
  // A process that ignores SIGTERM would otherwise hold its turn or render forever.
  const force = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) signal("SIGKILL");
  }, 5000);
  force.unref();
  child.once("close", () => clearTimeout(force));
}

export const DETACH_FOR_GROUP_KILL = !isWindows;
