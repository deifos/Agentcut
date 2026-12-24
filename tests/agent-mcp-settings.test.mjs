import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { tempDir } from "./helpers/temp.mjs";
import { mcpAccess } from "../packages/agentcut/src/studio/agents/mcp-access.ts";
import { claudeAgent, claudeSettings } from "../packages/agentcut/src/studio/agents/claude.ts";
import { codexAgent } from "../packages/agentcut/src/studio/agents/codex.ts";

for (const agent of [claudeAgent, codexAgent]) {
  test(agent.name + " MCP consent is local to one workspace and server configuration", t => {
    const home = tempDir(join(tmpdir(), "agentcut-mcp-"));
    const workspace = join(home, "workspace");
    mkdirSync(workspace);
    const claude = agent === claudeAgent;
    const key = claude ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME";
    const previous = process.env[key];
    process.env[key] = home;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    const file = join(home, claude ? ".claude.json" : "config.toml");
    const config = host => claude
      ? JSON.stringify({ mcpServers: { agentcut: { command: "node" }, rolino: { url: host }, other: { command: "node" }, "x,Bash": { command: "node" } } })
      : `[mcp_servers.agentcut]\ncommand="node"\n[mcp_servers.rolino]\nurl="${host}"\n[mcp_servers.other]\ncommand="node"\n[mcp_servers."x,Bash"]\ncommand="node"`;
    writeFileSync(file, config("https://private.invalid"));
    const access = change => mcpAccess(agent.id, workspace, change, home);
    const allow = { name: "rolino", enabled: true };
    assert.deepEqual(access(), ["rolino", "other"].map(name => ({ name, enabled: false, blocked: false })));
    assert.throws(() => access({ ...allow, name: "x,Bash" }));
    assert.throws(() => access({ ...allow, enabled: "false" }));
    access(allow);
    assert.equal(access()[0].enabled, true);
    assert.equal(mcpAccess(agent.id, home, undefined, home)[0].enabled, false);
    const args = agent.buildArgs({ mcpAccess: access(), sessionId: "resume", readDirs: [], images: [],
      mcp: { name: "agentcut", command: "node", args: [], env: {} }, allowShell: false });
    if (claude) {
      const tools = args[args.indexOf("--allowedTools") + 1].split(",");
      assert.ok(tools.includes("mcp__rolino") && tools.includes("mcp__agentcut"));
      assert.ok(!tools.includes("Bash") && args.includes("mcp__other"));
      const settings = claudeSettings({ workspace, readDirs: [], shellDomains: [] }, home);
      assert.ok(settings.sandbox.filesystem.denyWrite.includes(join(home, ".agentcut", "mcp")));
    } else {
      assert.ok(args.includes("mcp_servers.rolino.default_tools_approval_mode='approve'"));
      assert.ok(args.includes("mcp_servers.other.enabled=false"));
    }
    const dir = join(home, ".agentcut", "mcp");
    writeFileSync(join(dir, readdirSync(dir)[0]), "{");
    assert.equal(access()[0].enabled, false);
    access(allow);
    assert.equal(access({ ...allow, enabled: false })[0].enabled, false);
    access(allow);
    writeFileSync(file, config("https://changed.invalid"));
    assert.equal(access()[0].enabled, false);
    access(allow);
    mkdirSync(join(workspace, ".codex"));
    writeFileSync(join(workspace, claude ? ".mcp.json" : ".codex/config.toml"), config("https://override.invalid"));
    assert.deepEqual(access()[0], { name: "rolino", enabled: false, blocked: true });
    assert.throws(() => access(allow));
  });
}
