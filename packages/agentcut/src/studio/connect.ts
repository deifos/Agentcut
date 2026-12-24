// `agentcut connect`: let the user's own Claude Code or Codex use Agentcut from any folder.
//
// The agent is given a small launcher in ~/.agentcut/agent/, not the package itself: npx and updates move
// the package around, so the launcher looks up where it is now each time the agent starts it.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, sep } from "node:path";
import { parse } from "smol-toml";
import { PACKAGE_VERSION } from "../config.js";
import { desktopApp } from "../desktop.js";
import { AGENTS, detectAgent, type AgentInfo } from "./agents/index.js";
import { atomicWrite } from "./projects.js";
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
  atomicWrite(installPath(), `${JSON.stringify(install, null, 2)}\n`);
  atomicWrite(launcherPath(), LAUNCHER);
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

interface ConnectCommands {
  add(command: string[], env?: Record<string, string>): string[];
  remove: string[];
  after?(): void;
  /** Exits 0 when the user is signed in. */
  signedIn: string[];
  /** The agent's saved MCP servers. */
  servers(): unknown;
}

const COMMANDS: Record<string, ConnectCommands> = {
  claude: {
    add: (command, env = {}) => ["mcp", "add", "--scope", "user", SERVER, ...Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`]), "--", ...command],
    remove: ["mcp", "remove", "--scope", "user", SERVER],
    signedIn: ["auth", "status"],
    servers() {
      const dir = process.env.CLAUDE_CONFIG_DIR || homedir();
      return (JSON.parse(readFileSync(join(dir, ".claude.json"), "utf8")) as { mcpServers?: unknown }).mcpServers;
    },
  },
  codex: {
    add: (command, env = {}) => ["mcp", "add", SERVER, ...Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`]), "--", ...command],
    remove: ["mcp", "remove", SERVER],
    signedIn: ["login", "status"],
    servers: () => parse(readFileSync(codexConfigPath(), "utf8")).mcp_servers,
    after() {
      // The real path: some people keep this file somewhere else and link to it.
      const path = realpathSync(codexConfigPath());
      const before = readFileSync(path, "utf8");
      const after = withCodexTimeouts(before);
      if (after === before) return;
      // It can hold keys: the new file stays as private as the old one.
      const temporary = `${path}.agentcut`;
      try {
        writeFileSync(temporary, after, { mode: statSync(path).mode & 0o777 });
        renameSync(temporary, path);
      } finally {
        rmSync(temporary, { force: true });
      }
    },
  },
};

export interface AgentStatus {
  id: string;
  product: string;
  installUrl: string;
  found: boolean;
  path: string | null;
  version: string | null;
  signedIn: boolean;
  connected: boolean;
}

/** The agent's saved Agentcut entry. */
function savedEntry(id: string) {
  try {
    return (COMMANDS[id].servers() as Record<string, { command?: unknown; args?: unknown; env?: Record<string, string> }> | undefined)?.[SERVER] ?? null;
  } catch {
    return null;
  }
}

/** Whether that entry mentions this file. A config may write \\ or / in it. */
function entryUses(id: string, file: string) {
  const plain = (value: string) => value.replace(/[\\/]+/g, "/");
  return plain(JSON.stringify(savedEntry(id) ?? "")).includes(plain(file));
}

/** The Node.js in the entry is gone: some systems keep each version in its own folder, and an update removes it. */
function lostNode(id: string) {
  const command = savedEntry(id)?.command;
  return typeof command === "string" && isAbsolute(command) && !existsSync(command);
}
const isConnected = (id: string) => existsSync(launcherPath()) && entryUses(id, launcherPath()) && !lostNode(id);

/** Connects agents again whose saved Node.js is gone. Reads two files when there is nothing to do. */
export function repairConnections() {
  for (const id of Object.keys(COMMANDS)) {
    if (!existsSync(launcherPath()) || !entryUses(id, launcherPath()) || !lostNode(id)) continue;
    const [agent] = chosenAgents(id);
    if (agent?.found && agent.path) register(id, agent.path);
  }
}

/** For the app's setup screen: which agents are here, signed in and connected. */
export function agentStatuses(): AgentStatus[] {
  return chosenAgents().map(({ id, product, installUrl, found, path, version }) => ({
    id, product, installUrl, found, path, version,
    signedIn: Boolean(found && path && runAgent(path, COMMANDS[id].signedIn).status === 0),
    connected: found && isConnected(id),
  }));
}

export interface AgentConnection {
  agent: AgentInfo;
  ok: boolean;
  error?: string;
}

function chosenAgents(id?: string) {
  return AGENTS.filter((agent) => !id || agent.id === id).map((agent) => detectAgent(agent));
}

/** Returns what went wrong, or null. */
function register(id: string, path: string): string | null {
  const commands = COMMANDS[id];
  const before = savedEntry(id);
  // `add` refuses a name that exists; removing one that doesn't is harmless.
  runAgent(path, commands.remove);
  const result = runAgent(path, commands.add([process.execPath, launcherPath()]));
  if (result.status !== 0) {
    if (typeof before?.command === "string" && !savedEntry(id)) {
      runAgent(path, commands.add([before.command, ...(Array.isArray(before.args) ? before.args.map(String) : [])], before.env));
      try {
        commands.after?.();
      } catch {}
    }
    return (result.stderr || result.stdout || result.error?.message || "It refused the connection.").trim().slice(-400);
  }
  try {
    commands.after?.();
  } catch (error) {
    return `Connected, but its time limits weren't set: ${(error as Error).message}`;
  }
  return null;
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
    const error = register(agent.id, agent.path);
    return error ? { agent, ok: false, error } : { agent, ok: true };
  });
}

export function disconnectAgents(options: { agent?: string }): AgentConnection[] {
  return chosenAgents(options.agent)
    .filter((agent) => agent.found && agent.path)
    // Uninstalling the app keeps a connection that `npx agentcut connect` made.
    .filter((agent) => !desktopApp || entryUses(agent.id, process.execPath))
    .map((agent) => {
      const result = runAgent(agent.path!, COMMANDS[agent.id].remove);
      const output = `${result.stderr ?? ""}${result.stdout ?? ""}`;
      const ok = result.status === 0 || /no mcp server/i.test(output);
      return { agent, ok, ...(ok ? {} : { error: output.trim().slice(-400) }) };
    });
}
