// `agentcut connect`: let the user's own Claude Code or Codex use Agentcut from any folder.
//
// The agent is given a small launcher in ~/.agentcut/agent/, not the package itself: npx and updates move
// the package around, so the launcher looks up where it is now each time the agent starts it.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { PACKAGE_VERSION } from "../config.js";
import { AGENTS, detectAgent, type AgentInfo } from "./agents/index.js";
import { MCP_ENTRY } from "./workspace.js";

const SERVER = "agentcut";

export interface AgentInstall {
  version: string;
  /** The MCP server file of the package that ran last. */
  entry: string;
  /** Workspace, port and studio page to start with. */
  dir: string;
  port?: string;
  editorOrigin?: string;
}

export function agentHome() {
  return process.env.AGENTCUT_AGENT_HOME || join(homedir(), ".agentcut", "agent");
}
const installPath = () => join(agentHome(), "install.json");
const launcherPath = () => join(agentHome(), "launch.mjs");

const LAUNCHER = `// Managed by agentcut. Starts Agentcut's tools for your coding agent.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const install = JSON.parse(readFileSync(new URL("./install.json", import.meta.url), "utf8"));
process.env.AGENTCUT_AUTOSTART = "1";
process.env.AGENTCUT_DIR = install.dir;
if (install.port) process.env.AGENTCUT_PORT = install.port;
if (install.editorOrigin) process.env.AGENTCUT_EDITOR_ORIGIN = install.editorOrigin;

if (existsSync(install.entry)) {
  await import(pathToFileURL(install.entry).href);
} else {
  // npm's cache was cleared: fetch the package again.
  const child = process.platform === "win32"
    ? spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", "npx -y agentcut mcp"], { stdio: "inherit", windowsHide: true })
    : spawn("npx", ["-y", "agentcut", "mcp"], { stdio: "inherit" });
  child.on("error", (error) => { console.error(error.message); process.exit(1); });
  child.on("exit", (code) => process.exit(code ?? 1));
}
`;

export function readInstall(): AgentInstall | null {
  try {
    return JSON.parse(readFileSync(installPath(), "utf8")) as AgentInstall;
  } catch {
    return null;
  }
}

function writeInstall(install: AgentInstall) {
  mkdirSync(agentHome(), { recursive: true });
  writeFileSync(installPath(), `${JSON.stringify(install, null, 2)}\n`);
  writeFileSync(launcherPath(), LAUNCHER);
}

export function isNewer(a: string, b: string) {
  const parts = (version: string) => version.split(/[.-]/).slice(0, 3).map((part) => Number(part) || 0);
  const [left, right] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i += 1) if (left[i] !== right[i]) return left[i] > right[i];
  return false;
}

/** After an update, connected agents use the new version too. A source checkout never takes over an install. */
export function refreshInstall(entry = MCP_ENTRY, version = PACKAGE_VERSION) {
  const install = readInstall();
  if (!install || install.entry === entry || !entry.split(sep).includes("node_modules")) return;
  if (existsSync(install.entry) && isNewer(install.version, version)) return;
  writeInstall({ ...install, entry, version });
}

function runAgent(path: string, args: string[]) {
  const options = { encoding: "utf8" as const, timeout: 30_000, windowsHide: true, cwd: homedir() };
  if (!/\.(cmd|bat)$/i.test(path)) return spawnSync(path, args, options);
  const line = [path, ...args].map((arg) => `"${arg.replace(/"/g, '""')}"`).join(" ");
  return spawnSync(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"${line}"`], { ...options, windowsVerbatimArguments: true });
}

function codexConfigPath() {
  return join(process.env.CODEX_HOME || join(homedir(), ".codex"), "config.toml");
}

/** `codex mcp add` can't set timeouts, and Codex gives up on a tool after a minute: exports take longer. */
export function withCodexTimeouts(toml: string) {
  return toml.replace(/^(\[mcp_servers\.agentcut\][ \t]*\r?\n)(?!startup_timeout_sec)/m, "$1startup_timeout_sec = 60\ntool_timeout_sec = 1800\n");
}

const COMMANDS: Record<string, { add(command: string[]): string[]; remove: string[]; after?(): void }> = {
  claude: {
    add: (command) => ["mcp", "add", "--scope", "user", SERVER, "--", ...command],
    remove: ["mcp", "remove", "--scope", "user", SERVER],
  },
  codex: {
    add: (command) => ["mcp", "add", SERVER, "--", ...command],
    remove: ["mcp", "remove", SERVER],
    after() {
      const path = codexConfigPath();
      writeFileSync(path, withCodexTimeouts(readFileSync(path, "utf8")));
    },
  },
};

export interface AgentConnection {
  agent: AgentInfo;
  ok: boolean;
  error?: string;
}

function chosenAgents(id?: string) {
  return AGENTS.filter((agent) => !id || agent.id === id).map((agent) => detectAgent(agent));
}

/** Add Agentcut to every installed agent (or just one). Running it again updates the entry. */
export function connectAgents(options: { agent?: string; dir: string }): AgentConnection[] {
  const agents = chosenAgents(options.agent);
  if (agents.some((agent) => agent.found)) {
    writeInstall({
      version: PACKAGE_VERSION,
      entry: MCP_ENTRY,
      dir: options.dir,
      port: process.env.AGENTCUT_PORT,
      editorOrigin: process.env.AGENTCUT_EDITOR_ORIGIN,
    });
  }
  return agents.map((agent) => {
    if (!agent.found || !agent.path) return { agent, ok: false, error: agent.error || "Not installed." };
    const commands = COMMANDS[agent.id];
    // `add` refuses a name that exists; removing one that doesn't is harmless.
    runAgent(agent.path, commands.remove);
    const result = runAgent(agent.path, commands.add([process.execPath, launcherPath()]));
    if (result.status !== 0) {
      return { agent, ok: false, error: (result.stderr || result.stdout || result.error?.message || "It refused the connection.").trim().slice(-400) };
    }
    try {
      commands.after?.();
    } catch (error) {
      return { agent, ok: false, error: `Connected, but its time limits weren't set: ${(error as Error).message}` };
    }
    return { agent, ok: true };
  });
}

export function disconnectAgents(options: { agent?: string }): AgentConnection[] {
  return chosenAgents(options.agent)
    .filter((agent) => agent.found && agent.path)
    .map((agent) => {
      const result = runAgent(agent.path!, COMMANDS[agent.id].remove);
      const output = `${result.stderr ?? ""}${result.stdout ?? ""}`;
      const ok = result.status === 0 || /no mcp server/i.test(output);
      return { agent, ok, ...(ok ? {} : { error: output.trim().slice(-400) }) };
    });
}
