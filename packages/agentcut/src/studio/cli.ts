#!/usr/bin/env node
// `npx -y agentcut` — the local half of Agentcut.
import { BridgeTakeoverError, setBridgeExtension, startOwnedBridge, stopBackgroundHelper } from "../bridge.js";
import { getConfig, PACKAGE_VERSION } from "../config.js";
import { debugLog } from "../log.js";
import { AGENTS, getAgent } from "./agents/index.js";
import { claudeSandboxAvailable } from "./agents/claude.js";
import { agentStatuses, connectAgents, disconnectAgents, readInstall, refreshInstall, repairConnections } from "./connect.js";
import { DEFAULT_ALLOWED_ORIGINS, STUDIO_APP_URL, StudioHost } from "./host.js";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defaultWorkspaceDir, scaffoldWorkspace, type WorkspacePaths } from "./workspace.js";

const COMMANDS = ["connect", "disconnect", "agents", "stop", "mcp"] as const;

interface CliOptions {
  command: (typeof COMMANDS)[number] | null;
  /** Started by a connected agent (./autostart.ts). */
  background: boolean;
  /** Started by the desktop app, which stops it when it quits. */
  app: boolean;
  json: boolean;
  dir: string;
  allowBash: boolean;
  origins: string[];
  addDirs: string[];
  removeDirs: string[];
  shellDomains: string[];
  agent: string | undefined;
  help: boolean;
  version: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    command: null,
    background: false,
    app: false,
    json: false,
    dir: process.env.AGENTCUT_DIR || "",
    allowBash: true,
    origins: [],
    addDirs: [],
    removeDirs: [],
    shellDomains: [],
    agent: process.env.AGENTCUT_AGENT || undefined,
    help: false,
    version: false,
  };
  const command = COMMANDS.find((name) => name === argv[0]);
  if (command) {
    options.command = command;
    argv = argv.slice(1);
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      i += 1;
      return value;
    };
    if (arg === "--dir") options.dir = next();
    else if (arg.startsWith("--dir=")) options.dir = arg.slice(6);
    else if (arg === "--port") process.env.AGENTCUT_PORT = next();
    else if (arg.startsWith("--port=")) process.env.AGENTCUT_PORT = arg.slice(7);
    else if (arg === "--origin") options.origins.push(next());
    else if (arg.startsWith("--origin=")) options.origins.push(arg.slice(9));
    else if (arg === "--background") options.background = true;
    else if (arg === "--app") options.app = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--no-bash") options.allowBash = false;
    else if (arg === "--add-dir") options.addDirs.push(next());
    else if (arg.startsWith("--add-dir=")) options.addDirs.push(arg.slice(10));
    else if (arg === "--remove-dir") options.removeDirs.push(next());
    else if (arg.startsWith("--remove-dir=")) options.removeDirs.push(arg.slice(13));
    else if (arg === "--allow-domain") options.shellDomains.push(next());
    else if (arg.startsWith("--allow-domain=")) options.shellDomains.push(arg.slice(15));
    else if (arg === "--agent") options.agent = next();
    else if (arg.startsWith("--agent=")) options.agent = arg.slice(8);
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--version" || arg === "-v") options.version = true;
    else throw new Error(`Unknown option ${arg}`);
  }
  // The app and a connected agent work in the folder the user connected.
  options.dir ||= (options.app || command === "connect" ? readInstall()?.dir : undefined) || defaultWorkspaceDir();
  const fromEnv = (process.env.AGENTCUT_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  options.origins = [...options.origins, ...fromEnv].map((origin) => origin.replace(/\/+$/, ""));
  for (const domain of options.shellDomains) {
    if (!/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain)) throw new Error(`--allow-domain takes a site like cdn.example.com or *.example.com, not "${domain}".`);
  }
  if (options.agent && !getAgent(options.agent)) {
    throw new Error(`Unknown agent "${options.agent}". Choose one of: ${AGENTS.map((agent) => agent.id).join(", ")}`);
  }
  return options;
}

const HELP = `Agentcut ${PACKAGE_VERSION}

Runs the local side of Agentcut: the bridge on 127.0.0.1:32118,
your video workspace, live bundles for the preview, and a coding agent for chat
(${AGENTS.map((agent) => agent.product).join(" or ")}: whichever you have; switch in the chat).

Usage: npx -y agentcut [options]
       npx -y agentcut connect       Use Agentcut from your own ${AGENTS.map((agent) => agent.product).join(" or ")}: ask it to
                                     "create a video about ... using Agentcut" in any folder
                                     (--agent <id> for one of them, --dir <path> for your workspace)
       npx -y agentcut disconnect    Undo that
       npx -y agentcut stop          Stop the Agentcut a connected agent started in the background

  --dir <path>      Workspace folder (default: ~/Agentcut)
  --port <n>        Bridge port (default 32118)
  --origin <url>    Also allow this web origin (repeatable)
  --agent <id>      Agent the chat starts with: ${AGENTS.map((agent) => agent.id).join(", ")} (default: the first one installed)
  --add-dir <path>  Let the agent read another folder, e.g. your app's repo (it may not change it;
                    remembered for the next runs)
  --remove-dir <p>  Forget a folder added with --add-dir
  --no-bash         Don't let the agent run shell commands (Codex always has a sandboxed shell:
                    this turns off its network access instead)
  --allow-domain <site>
                    Also let Claude Code's sandboxed shell reach this site (repeatable; it starts
                    with npm and the sound sources the agent searches)
  -h, --help        Show this help
`;

/** Folders the agent may read besides the workspace, kept in .agentcut/settings.json. */
function resolveReadFolders(paths: WorkspacePaths, add: string[], remove: string[]) {
  const file = join(paths.internal, "settings.json");
  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {}
  const saved = Array.isArray(settings.readFolders) ? settings.readFolders.filter((d): d is string => typeof d === "string") : [];
  const removed = new Set(remove.map((d) => resolve(d).toLowerCase()));
  const folders: string[] = [];
  for (const dir of [...saved, ...add.map((d) => resolve(d))]) {
    if (removed.has(dir.toLowerCase()) || folders.some((f) => f.toLowerCase() === dir.toLowerCase())) continue;
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      process.stderr.write(`  Skipping ${dir}: not a folder.\n`);
      continue;
    }
    folders.push(dir);
  }
  if (add.length || remove.length) {
    writeFileSync(file, `${JSON.stringify({ ...settings, readFolders: folders }, null, 2)}\n`);
  }
  return folders;
}

/** `agentcut connect` and `agentcut disconnect`. */
function changeConnection(options: CliOptions) {
  const connecting = options.command === "connect";
  const results = connecting
    ? connectAgents({ agent: options.agent, dir: resolve(options.dir) })
    : disconnectAgents({ agent: options.agent });
  if (options.json) {
    process.stdout.write(`${JSON.stringify(results.map(({ agent, ok, error }) => ({ id: agent.id, ok, error })))}\n`);
    return;
  }
  const lines = results.map(({ agent, ok, error }) =>
    ok
      ? `  ${agent.product.padEnd(11)} ${connecting ? "connected" : "disconnected"}`
      : `  ${agent.product.padEnd(11)} ${agent.found ? `failed: ${error}` : `not found (install from ${agent.installUrl} and log in)`}`,
  );
  const done = results.some((result) => result.ok);
  if (connecting && done) {
    lines.push(
      "",
      `  Workspace   ${resolve(options.dir)}`,
      "",
      "  Start a new session in your agent, then ask for example:",
      '    "Create a 20 second video about my bakery using Agentcut"',
      '    "Open holiday.mp4 in Agentcut"',
      "  Agentcut starts by itself and opens in your browser.",
    );
  }
  if (!results.length) lines.push("  No coding agent found.");
  process.stdout.write(`\n${lines.join("\n")}\n\n`);
  if (!done) process.exitCode = 1;
}

async function stopHelper() {
  const messages = {
    stopped: "Agentcut stopped.",
    busy: "Agentcut didn't stop in time. Try again in a moment.",
    app: "The Agentcut app is running. To stop it, right-click its icon near the clock (or in the menu bar) and choose Quit Agentcut.",
    window: "Agentcut runs in its own window. Press Ctrl+C there to stop it.",
    none: "Agentcut isn't running.",
  };
  const result = await stopBackgroundHelper(true);
  process.stdout.write(`${messages[result]}\n`);
  if (result === "busy" || result === "window" || result === "app") process.exitCode = 1;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(HELP);
    return;
  }
  if (options.version) {
    process.stdout.write(`${PACKAGE_VERSION}\n`);
    return;
  }

  if (options.command === "mcp") {
    await import("../index.js");
    return;
  }
  if (options.command === "stop") return stopHelper();
  if (options.command === "agents") {
    process.stdout.write(`${JSON.stringify(agentStatuses())}\n`);
    return;
  }
  if (options.command) return changeConnection(options);

  // A helper started by a connected agent makes way for one with a window, unless it is working.
  if (!options.background && (await stopBackgroundHelper()) === "busy") {
    process.stderr.write("Agentcut is already working in the background or in its app. Wait for it to finish, quit the app, or run: npx -y agentcut stop\n");
    process.exit(1);
  }
  refreshInstall();
  repairConnections();
  const { paths, created } = scaffoldWorkspace(options.dir);
  const readFolders = resolveReadFolders(paths, options.addDirs, options.removeDirs);
  const { port } = getConfig();
  const host: StudioHost = new StudioHost({
    background: options.background || options.app ? { stop: () => void shutdown(), app: options.app } : undefined,
    paths,
    port,
    allowBash: options.allowBash,
    addDirs: readFolders,
    shellDomains: options.shellDomains,
    agent: options.agent,
    allowedOrigins: [...DEFAULT_ALLOWED_ORIGINS, ...options.origins],
  });
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    await host.stop();
    process.exit(0);
  };
  setBridgeExtension(host);

  try {
    await startOwnedBridge();
  } catch (error) {
    const reason = error instanceof BridgeTakeoverError ? error.reason : (error as NodeJS.ErrnoException).code;
    const messages: Record<string, string> = {
      studio_running: `Agentcut is already running (port ${port}). Use that window, or close it first.\n`,
      old_mcp:
        `Port ${port} is used by an older Agentcut MCP server inside an agent session.\n` +
        `Restart that session (it picks up the new version) or close it, then start Agentcut again.\n`,
      unknown_owner: `Port ${port} is used by another program. Close it and start Agentcut again (the Agentcut page always uses this port).\n`,
      EADDRINUSE: `Port ${port} is still busy. Wait a moment and start Agentcut again.\n`,
    };
    const message = typeof reason === "string" ? messages[reason] : undefined;
    if (message) {
      process.stderr.write(message);
      process.exit(1);
    }
    throw error;
  }
  host.start();
  const agents = await host.getAgents();
  const defaultAgent = await host.defaultAgent();

  const lines = [
    "",
    `  Agentcut ${PACKAGE_VERSION}`,
    "",
    `  Workspace   ${paths.root}${created ? "  (new)" : ""}`,
    `  Bridge      http://127.0.0.1:${port}`,
    ...agents.map(
      (agent) =>
        `  ${agent.product.padEnd(11)} ${
          agent.found
            ? `found (${agent.version ?? "unknown version"})${agent.id === defaultAgent ? ", default" : ""}`
            : `not found (install from ${agent.installUrl} and log in)`
        }`,
    ),
    ...(agents.some((agent) => agent.found)
      ? []
      : ["  No coding agent found: install one of the above, log in once, then start Agentcut again."]),
    `  Shell tools ${
      !options.allowBash
        ? "off (--no-bash)"
        : claudeSandboxAvailable()
          ? "sandboxed (Claude Code: workspace and listed sites; Codex: workspace, open network)"
          : "allowed, but Claude Code can't be sandboxed here: use --no-bash with files you don't trust"
    }`,
    `  Extra folders ${readFolders.length ? readFolders.join(", ") : "none configured (add a folder with --add-dir <path>)"}`,
    "",
    `  Open ${STUDIO_APP_URL}/studio in Chrome.`,
    "  Keep this window open while you work. Ctrl+C to stop.",
    "",
  ];
  process.stdout.write(`${lines.join("\n")}\n`);

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  debugLog(`studio fatal ${error instanceof Error ? error.stack : String(error)}`);
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
