import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { helperEnv, studioUrl } from "../packages/agentcut/src/studio/autostart.ts";
import { agentStatuses, connectAgents, isNewer, readInstall, refreshInstall, repairConnections, withCodexTimeouts } from "../packages/agentcut/src/studio/connect.ts";
import { openTerminal } from "../packages/desktop/src/terminal.ts";
import { localMedia } from "../packages/agentcut/src/studio/import-media.ts";
import { tempDir } from "./helpers/temp.mjs";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=", "base64");

async function freePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}

/** Runs with these environment variables, and puts the old ones back. */
async function withEnv(values, run) {
  const before = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/** Installs the launcher without touching a real agent: the stand-in only answers. */
function connect(home, dir, port) {
  const windows = process.platform === "win32";
  const fake = join(home, windows ? "claude.cmd" : "claude");
  const log = join(home, "calls.txt");
  writeFileSync(
    fake,
    windows ? `@echo off\r\necho %*>>"${log}"\r\necho 1.0.0\r\n` : `#!/bin/sh\necho "$@" >> "${log}"\necho 1.0.0\n`,
    { mode: 0o755 },
  );
  return withEnv({ AGENTCUT_AGENT_HOME: home, AGENTCUT_CLAUDE: fake, AGENTCUT_PORT: String(port) }, () => {
    const [result] = connectAgents({ agent: "claude", dir });
    return { result, calls: readFileSync(log, "utf8") };
  });
}

test("connect registers the launcher for every folder", async () => {
  const home = tempDir(join(tmpdir(), "agentcut connect-"));
  const { result, calls } = await connect(home, join(home, "work"), 32999);
  assert.equal(result.ok, true, result.error);
  assert.match(calls, /mcp"? "?add"? "?--scope"? "?user"? "?agentcut/);
  assert.match(calls, /launch\.mjs/);
  assert.ok(existsSync(join(home, "launch.mjs")));
});

test("the app's setup screen sees what is installed, signed in and connected", async () => {
  const home = tempDir(join(tmpdir(), "agentcut-status-"));
  await connect(home, home, 32999);
  const fake = join(home, process.platform === "win32" ? "claude.cmd" : "claude");
  await withEnv({ AGENTCUT_AGENT_HOME: home, AGENTCUT_CLAUDE: fake, AGENTCUT_CODEX: join(home, "missing"), CLAUDE_CONFIG_DIR: home }, () => {
    const claude = () => agentStatuses().find((agent) => agent.id === "claude");
    assert.deepEqual([claude().found, claude().signedIn, claude().connected], [true, true, false]);
    const launcher = join(home, "launch.mjs").replaceAll("\\", "/");
    writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: { agentcut: { command: "node", args: [launcher] } } }));
    assert.equal(claude().connected, true);
    const codex = agentStatuses().find((agent) => agent.id === "codex");
    assert.deepEqual([codex.found, codex.signedIn, codex.connected], [false, false, false]);
  });
});

/** A stand-in agent that keeps its servers in .claude.json, like the real one. `refuse` makes `mcp add` fail once. */
function fakeClaude(home) {
  const script = join(home, "fake.mjs");
  writeFileSync(script, `
    import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
    const file = ${JSON.stringify(join(home, ".claude.json"))}, refuse = ${JSON.stringify(join(home, "refuse"))};
    const args = process.argv.slice(2), config = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { mcpServers: {} };
    if (args[1] === "remove") delete config.mcpServers.agentcut;
    if (args[1] === "add") {
      if (existsSync(refuse)) { rmSync(refuse); console.error("no space left"); process.exit(1); }
      const [command, ...rest] = args.slice(args.indexOf("--") + 1);
      const env = args.includes("--env") ? { env: Object.fromEntries([args[args.indexOf("--env") + 1].split("=")]) } : {};
      config.mcpServers.agentcut = { command, args: rest, ...env };
    }
    writeFileSync(file, JSON.stringify(config));
    console.log("1.0.0");`);
  const windows = process.platform === "win32";
  const fake = join(home, windows ? "claude.cmd" : "claude");
  writeFileSync(fake, windows ? `@"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  const saved = () => JSON.parse(readFileSync(join(home, ".claude.json"), "utf8")).mcpServers.agentcut;
  const env = { AGENTCUT_AGENT_HOME: home, AGENTCUT_CLAUDE: fake, AGENTCUT_CODEX: join(home, "missing"), CLAUDE_CONFIG_DIR: home };
  return { env, saved, change: (entry) => writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: { agentcut: entry } })) };
}

test("a failed connection keeps the one that was there", async () => {
  const home = tempDir(join(tmpdir(), "agentcut keep-"));
  const { env, saved, change } = fakeClaude(home);
  await withEnv(env, () => {
    change({ command: "older-node", args: ["old.mjs"], env: { KEEP: "me" } });
    writeFileSync(join(home, "refuse"), "");
    const [result] = connectAgents({ agent: "claude", dir: home });
    assert.equal(result.ok, false);
    assert.match(result.error, /no space left/);
    assert.deepEqual(saved(), { command: "older-node", args: ["old.mjs"], env: { KEEP: "me" } });
  });
});

test("a connection whose Node.js is gone is repaired, and others are left alone", async () => {
  const home = tempDir(join(tmpdir(), "agentcut repair-"));
  const { env, saved, change } = fakeClaude(home);
  await withEnv(env, () => {
    assert.equal(connectAgents({ agent: "claude", dir: home })[0].ok, true);
    const claude = () => agentStatuses().find((agent) => agent.id === "claude");
    const args = saved().args;
    change({ command: resolve(home, "node-20", "node"), args });
    assert.equal(claude().connected, false);
    repairConnections();
    assert.deepEqual(saved(), { command: process.execPath, args });
    assert.equal(claude().connected, true);
    change({ command: resolve(home, "node-20", "node"), args: ["something-else.mjs"] });
    repairConnections();
    assert.deepEqual(saved().args, ["something-else.mjs"]);
  });
});

test("the app's Install and Sign in buttons really run their script", { skip: process.platform !== "win32" }, async () => {
  const file = join(tempDir(join(tmpdir(), "agentcut terminal-")), "it's done.txt");
  await openTerminal(`Set-Content -LiteralPath '${file.replaceAll("'", "''")}' -Value "$env:AGENTCUT_TEST"`, { ...process.env, AGENTCUT_TEST: "ran" });
  for (let i = 0; i < 100 && !existsSync(file); i += 1) await new Promise((done) => setTimeout(done, 200));
  assert.equal(readFileSync(file, "utf8").trim(), "ran");
});

test("an update moves the connection, but a checkout or an older version doesn't", async () => {
  const home = tempDir(join(tmpdir(), "agentcut-refresh-"));
  await connect(home, home, 32999);
  await withEnv({ AGENTCUT_AGENT_HOME: home }, () => {
    const old = readInstall().entry;
    refreshInstall(join(home, "checkout", "index.js"), "99.0.0");
    assert.equal(readInstall().entry, old);
    const installed = join(home, "node_modules", "agentcut", "dist", "index.js");
    refreshInstall(installed, "0.0.1");
    assert.equal(readInstall().entry, old);
    refreshInstall(installed, "99.0.0");
    assert.equal(readInstall().entry, installed);
    assert.equal(readInstall().dir, home);
  });
  assert.equal(isNewer("0.2.40", "0.2.9"), true);
  assert.equal(isNewer("0.2.9", "0.2.9"), false);
});

test("Codex gets long time limits once, and only for Agentcut", () => {
  const config = '[mcp_servers.other]\ncommand = "x"\n\n[mcp_servers.agentcut]\ncommand = "node"\n';
  const once = withCodexTimeouts(config);
  assert.match(once, /\[mcp_servers\.agentcut\]\nstartup_timeout_sec = 60\ntool_timeout_sec = 1800\ncommand/);
  assert.equal(once.match(/tool_timeout_sec/g).length, 1);
  assert.equal(withCodexTimeouts(once), once);
});

test("the helper doesn't inherit the session that started it", async () => {
  const env = helperEnv({ PATH: "p", CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s", CLAUDE_CODE_USE_BEDROCK: "1", AGENTCUT_AUTOSTART: "1", AGENTCUT_DIR: "d" });
  assert.deepEqual(env, { PATH: "p", CLAUDE_CODE_USE_BEDROCK: "1", AGENTCUT_DIR: "d" });
  await withEnv({ AGENTCUT_PORT: "4321" }, () => assert.match(studioUrl("bakery"), /\/studio\?project=bakery&helperPort=4321$/));
});

test("only real media files can be imported", async () => {
  const dir = tempDir(join(tmpdir(), "agentcut-media-"));
  writeFileSync(join(dir, "secret.png"), "password=hunter2");
  writeFileSync(join(dir, "Logo.dat"), PNG);
  await assert.rejects(localMedia(join(dir, "secret.png")), /Only video, audio and image/);
  await assert.rejects(localMedia("photo.png"), /full path/);
  await assert.rejects(localMedia(dir), /not a file/);
  await assert.rejects(localMedia(join(dir, "gone.png")), /no file/);
  const media = await localMedia(join(dir, "Logo.dat"));
  assert.deepEqual([media.name, media.kind, media.ext], ["Logo", "image", "png"]);
});

test("a connected agent starts Agentcut, imports a file and opens it", { timeout: 120_000 }, async () => {
  const home = tempDir(join(tmpdir(), "agentcut-autostart-"));
  const workspace = join(home, "workspace");
  const port = await freePort();
  await connect(home, workspace, port);
  mkdirSync(join(home, "pictures"));
  const picture = join(home, "pictures", "Shop Front.png");
  writeFileSync(picture, PNG);
  const base = `http://127.0.0.1:${port}`;
  const status = () => fetch(`${base}/status`).then((response) => response.json(), () => null);

  const client = new Client({ name: "outside-agent", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [join(home, "launch.mjs")],
    env: { ...process.env, AGENTCUT_AGENT_HOME: home, AGENTCUT_NO_OPEN: "1" },
    stderr: "pipe",
  }));
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw new Error(result.content.map((item) => item.text).join("\n"));
    return JSON.parse(result.content[0].text);
  };
  let page;
  try {
    assert.match(client.getInstructions(), /using Agentcut/);
    assert.equal(await status(), null, "connecting alone must not start anything");

    const { projects } = await call("agentcut_list_projects");
    assert.ok(projects.some((project) => project.slug === "welcome"));
    assert.equal((await status()).background, true);

    // Stand in for the browser page.
    const opened = [];
    page = new WebSocket(`ws://127.0.0.1:${port}/agentcut`);
    await new Promise((done, fail) => { page.onopen = done; page.onerror = fail; });
    page.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      const slug = message.data?.slug ?? message.params?.slug;
      if (JSON.stringify(message).includes("studio.open\"")) opened.push(slug);
      if (message.id && message.method) page.send(JSON.stringify({ id: message.id, result: { opened: true, project: message.params.project } }));
    };

    const imported = await call("agentcut_import_media", { path: picture });
    assert.equal(imported.slug, "shop-front");
    assert.equal(imported.shown, true, imported.note);
    assert.deepEqual(readFileSync(join(workspace, "projects", imported.slug, imported.path)), PNG);
    assert.ok(existsSync(picture), "the original stays");
    const again = await call("agentcut_import_media", { path: picture, project: imported.slug });
    assert.notEqual(again.path, imported.path);
    assert.deepEqual(await call("agentcut_open_project", { project: "welcome" }), { opened: true, project: "welcome" });
    assert.ok(opened.includes("shop-front") && opened.includes("welcome"));
    await assert.rejects(call("agentcut_open_project", { project: "nope" }), /no project "nope"/);

    // A web page can't stop it.
    const foreign = await fetch(`${base}/stop`, { method: "POST", headers: { origin: "https://example.com" }, body: "{}" });
    assert.equal(foreign.status, 403);
  } finally {
    page?.close();
    await client.close();
    assert.ok(await status(), "it outlives the agent's session");
    await fetch(`${base}/stop`, { method: "POST", body: '{"force":true}' });
    for (let i = 0; i < 50 && (await status()); i += 1) await new Promise((done) => setTimeout(done, 200));
    assert.equal(await status(), null);
  }
});

test("`agentcut stop` leaves the desktop app's helper running", async () => {
  const home = tempDir(join(tmpdir(), "agentcut app-"));
  const port = await freePort();
  const cli = resolve("packages/agentcut/dist/studio/cli.js");
  const env = { ...process.env, AGENTCUT_PORT: String(port), AGENTCUT_DIR: join(home, "work"), AGENTCUT_AGENT_HOME: home, CLAUDE_CONFIG_DIR: home, CODEX_HOME: home };
  const helper = spawn(process.execPath, [cli, "--app"], { env, stdio: "ignore" });
  const status = () => fetch(`http://127.0.0.1:${port}/status`).then((response) => response.json(), () => null);
  try {
    for (let i = 0; i < 100 && !(await status()); i += 1) await new Promise((done) => setTimeout(done, 200));
    assert.deepEqual([(await status()).app, (await status()).working], [true, false]);
    const stop = spawnSync(process.execPath, [cli, "stop"], { env, encoding: "utf8" });
    assert.match(stop.stdout, /Quit Agentcut/);
    assert.equal(stop.status, 1);
    assert.ok(await status());
    // The page's own export counts as work, so nothing stops it unasked.
    const page = new WebSocket(`ws://127.0.0.1:${port}/agentcut`);
    await new Promise((done, fail) => { page.onopen = done; page.onerror = fail; });
    const hello = (exporting) => page.send(JSON.stringify({ type: "hello", app: "agentcut", protocolVersion: 1, session: { workspace: "studio", exporting } }));
    const working = async (value) => { for (let i = 0; i < 50 && (await status()).working !== value; i += 1) await new Promise((done) => setTimeout(done, 50)); return (await status()).working; };
    hello(true);
    assert.equal(await working(true), true);
    assert.equal((await fetch(`http://127.0.0.1:${port}/stop`, { method: "POST", body: "{}" })).status, 409);
    hello(false);
    assert.equal(await working(false), false);
    page.close();
    // The app itself, and another Agentcut that takes over, still can.
    const exited = new Promise((done) => helper.once("exit", done));
    assert.equal((await fetch(`http://127.0.0.1:${port}/stop`, { method: "POST", body: "{}" })).status, 200);
    assert.equal(await exited, 0);
  } finally {
    helper.kill();
  }
});

test("the studio's own chat doesn't get the tools that reach other files", async () => {
  const client = new Client({ name: "studio-chat", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [resolve("packages/agentcut/dist/index.js")],
    env: { ...process.env, AGENTCUT_PORT: String(await freePort()) },
    stderr: "pipe",
  }));
  try {
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(names.includes("agentcut_create_project"));
    assert.ok(!names.includes("agentcut_import_media"));
    assert.ok(!names.includes("agentcut_list_projects"));
  } finally {
    await client.close();
  }
});
