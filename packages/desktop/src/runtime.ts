import { execFile, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { app } from "electron";

// The Node.js and helper that ship with the app (scripts/stage.mjs).
const root = app.isPackaged ? process.resourcesPath : join(__dirname, "..", "stage", `${process.platform}-${process.arch}`);
const windows = process.platform === "win32";
const nodeDir = windows ? join(root, "node") : join(root, "node", "bin");
export const NODE = join(nodeDir, windows ? "node.exe" : "node");
export const CLI = join(root, "helper", "node_modules", "agentcut", "dist", "studio", "cli.js");

export const runtimeReady = () => existsSync(NODE) && existsSync(CLI);

/** The port that connected agents use: `npx agentcut --port <n> connect` may have chosen another one. */
export const PORT = (() => {
  const known = (value: unknown) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0);
  try {
    const home = process.env.AGENTCUT_AGENT_HOME || join(homedir(), ".agentcut", "agent");
    const saved = JSON.parse(readFileSync(join(home, "install.json"), "utf8")) as { port?: unknown };
    return known(process.env.AGENTCUT_PORT) || known(saved.port) || 32118;
  } catch {
    return known(process.env.AGENTCUT_PORT) || 32118;
  }
})();

/** The PATH a new terminal would get. The app may have started before an agent was installed. */
function terminalPath() {
  const known = [join(homedir(), ".local", "bin")];
  let found = "";
  if (windows) {
    const read = (key: string) => {
      const { stdout } = spawnSync("reg.exe", ["query", key, "/v", "Path"], { encoding: "utf8", windowsHide: true, timeout: 5_000 });
      const value = /\bPath\s+REG_\w+\s+(.*)/i.exec(stdout ?? "")?.[1]?.trim() ?? "";
      return value.replace(/%([^%]+)%/g, (whole, name: string) => process.env[name] ?? whole);
    };
    found = [read("HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"), read("HKCU\\Environment")].join(delimiter);
    known.push(join(process.env.LOCALAPPDATA ?? "", "Programs", "OpenAI", "Codex", "bin"));
  } else {
    // Apps started from the Dock get a short PATH: ask the user's shell.
    const { stdout } = spawnSync(process.env.SHELL || "/bin/sh", ["-ilc", 'printf "__PATH__%s__PATH__" "$PATH"'], { encoding: "utf8", timeout: 8_000 });
    found = /__PATH__(.*)__PATH__/.exec(stdout ?? "")?.[1] ?? "";
    known.push("/opt/homebrew/bin", "/usr/local/bin");
  }
  const all = [found, process.env.PATH ?? "", ...known].join(delimiter).split(delimiter).filter(Boolean);
  return [...new Set(all)].join(delimiter);
}

export function helperEnv(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(path|ELECTRON_.*)$/i.test(key)));
  if (PORT !== 32118) env.AGENTCUT_PORT = String(PORT);
  const path = terminalPath();
  // People with their own npm keep it. For the others `npm install -g` must not write into the app,
  // where the next update would remove it. The helper itself always uses ours (ownNodeEnv).
  if (path.split(delimiter).some((dir) => existsSync(join(dir, windows ? "npm.cmd" : "npm")))) {
    return { ...env, PATH: [path, nodeDir].join(delimiter) };
  }
  const globals = join(homedir(), ".agentcut", "npm");
  return { ...env, npm_config_prefix: globals, PATH: [path, nodeDir, windows ? globals : join(globals, "bin")].join(delimiter) };
}

/** One helper command that answers with JSON. */
export function helperJson<T>(...args: string[]) {
  return new Promise<T>((resolve, reject) => {
    execFile(NODE, [CLI, ...args], { env: helperEnv(), cwd: homedir(), windowsHide: true, timeout: 90_000, encoding: "utf8" }, (error, stdout, stderr) => {
      try {
        resolve(JSON.parse(stdout) as T);
      } catch {
        reject(new Error(stderr.trim().slice(-400) || error?.message || "Agentcut didn't answer."));
      }
    });
  });
}
