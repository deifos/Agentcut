import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parse } from "smol-toml";
import { atomicWrite, StudioError } from "../projects.js";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

// Only read the agent's own configuration. Never grant access from an imported project's files.
function configured(agent: string, workspace: string, home: string) {
  if (agent === "codex") {
    const file = join(process.env.CODEX_HOME || join(home, ".codex"), "config.toml");
    return existsSync(file) ? record(parse(readFileSync(file, "utf8")).mcp_servers) : {};
  }
  if (agent !== "claude") throw new StudioError("Choose Claude Code or Codex.");
  const file = join(process.env.CLAUDE_CONFIG_DIR || home, ".claude.json");
  if (!existsSync(file)) return {};
  const config = JSON.parse(readFileSync(file, "utf8"));
  const local = config.projects?.[workspace.replaceAll("\\", "/")];
  return { ...record(config.mcpServers), ...record(local?.mcpServers) };
}

function workspaceServers(agent: string, workspace: string) {
  const file = agent === "codex" ? join(workspace, ".codex", "config.toml") : join(workspace, ".mcp.json");
  if (!existsSync(file)) return {};
  try {
    const text = readFileSync(file, "utf8");
    return record(agent === "codex" ? parse(text).mcp_servers : JSON.parse(text).mcpServers);
  } catch {
    // Do not approve by name if we cannot check for workspace overrides.
    return null;
  }
}

function readGrants(file: string) {
  try {
    return record(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return {};
  }
}

function hash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function mcpAccess(agent: string, workspace: string, change?: { name: unknown; enabled: unknown }, home = homedir()) {
  const file = join(home, ".agentcut", "mcp", hash([workspace, agent]) + ".json");
  try {
    const grants = readGrants(file);
    const overrides = workspaceServers(agent, workspace);
    const servers = Object.entries(configured(agent, workspace, home))
      .filter(([name, spec]) => /^[a-zA-Z0-9_-]+$/.test(name) && !name.includes("__") &&
        name !== "agentcut" && record(spec).enabled !== false && (record(spec).url || record(spec).command))
      .map(([name, spec]) => ({ name, fingerprint: hash(spec), blocked: !overrides || Object.hasOwn(overrides, name) }));
    if (change) {
      const server = servers.find(s => s.name === change.name);
      if (!server || server.blocked || typeof change.enabled !== "boolean") throw new StudioError("Check your MCP server settings.");
      if (change.enabled) grants[server.name] = server.fingerprint;
      else delete grants[server.name];
      mkdirSync(dirname(file), { recursive: true });
      atomicWrite(file, JSON.stringify(grants));
    }
    return servers.map(({ name, fingerprint, blocked }) => ({ name, blocked, enabled: !blocked && grants[name] === fingerprint }));
  } catch (error) {
    if (error instanceof StudioError) throw error;
    throw new StudioError("Could not access MCP settings. Check your agent configuration and file permissions.");
  }
}

export function turnMcpAccess(agent: string, workspace: string) {
  try {
    return mcpAccess(agent, workspace);
  } catch {
    // A broken config must not prevent editing or add any automatic approvals.
    return [];
  }
}
