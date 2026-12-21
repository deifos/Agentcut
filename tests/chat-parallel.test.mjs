import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tempDir } from "./helpers/temp.mjs";
import { ChatEngine, MAX_RUNNING_TURNS } from "../packages/agentcut/src/studio/chat.ts";
import { workspacePaths } from "../packages/agentcut/src/studio/workspace.ts";
import { codexAgent } from "../packages/agentcut/src/studio/agents/codex.ts";

/** An engine whose agent is a real process that works until `finish(prompt)`. */
function setup() {
  const dir = tempDir(join(tmpdir(), "agentcut-parallel-"));
  const script = join(dir, "agent.mjs");
  writeFileSync(script, `
import { existsSync, readFileSync } from "node:fs";
const name = readFileSync(0, "utf8").trim().split("\\n").at(-1);
setInterval(() => {
  if (!existsSync(${JSON.stringify(dir)} + "/done-" + name)) return;
  console.log('{"type":"turn.completed"}');
  process.exit(0);
}, 20);`);
  const events = [];
  const paths = workspacePaths(join(dir, "workspace"));
  const engine = new ChatEngine({
    paths, emit: (_event, data) => events.push(data), getPageContext: () => null, addDirs: [], shellDomains: [],
    allowBash: false, mcp: { name: "agentcut", command: "node", args: [], env: {} },
  });
  const adapter = { ...codexAgent, buildArgs: () => [script], settings: () => ({}) };
  engine.resolveAgent = async () => ({ adapter, path: process.execPath, agents: [], model: null, effort: null });
  const until = async (check) => {
    const deadline = Date.now() + 10_000;
    while (!check()) {
      if (Date.now() > deadline) throw new Error(`timed out: ${check}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  return {
    engine, events, paths, until,
    finish: (prompt) => writeFileSync(join(dir, `done-${prompt}`), ""),
    close: async () => { engine.cancelAll(); await until(() => engine.isIdle()); },
  };
}
const statuses = (engine, slug) => engine.history(slug).messages.map((message) => `${message.role}:${message.text ?? ""}:${message.status ?? ""}`);

test("projects run side by side while one project's messages stay in order", async () => {
  const { engine, until, finish, close, paths } = setup();
  try {
    assert.ok((await engine.send("alpha", "a1", {})).turnId);
    assert.equal((await engine.send("alpha", "a2", {})).position, 1);
    assert.ok((await engine.send("beta", "b1", {})).turnId, "another project starts right away");
    assert.ok(engine.isRunning("alpha") && engine.isRunning("beta"));
    for (const slug of ["alpha", "beta"]) {
      const config = JSON.parse(readFileSync(join(paths.chat, `${slug}.mcp.json`), "utf8"));
      assert.equal(config.mcpServers.agentcut.env.AGENTCUT_PROJECT, slug);
      assert.ok(existsSync(join(paths.chat, `${slug}.settings.json`)));
    }
    finish("b1");
    await until(() => !engine.isRunning("beta"));
    assert.deepEqual(statuses(engine, "alpha"), ["user:a1:", "assistant::running", "user:a2:queued"]);
    finish("a1");
    await until(() => statuses(engine, "alpha").length === 4);
    assert.deepEqual(statuses(engine, "alpha"), ["user:a1:", "assistant::done", "user:a2:", "assistant::running"]);
  } finally { await close(); }
});

test("messages past the limit wait for a free slot, then start in order", async () => {
  const { engine, until, finish, close } = setup();
  try {
    const slugs = Array.from({ length: MAX_RUNNING_TURNS }, (_, i) => `p${i}`);
    for (const slug of slugs) assert.ok((await engine.send(slug, slug, {})).turnId);
    assert.equal(engine.canStart("late"), false);
    assert.ok((await engine.send("late", "late", {})).queued);
    const later = await engine.send("later", "later", {});
    assert.ok(later.queued);
    // "Run now" there must not stop another project's agent; it only goes first.
    engine.sendQueuedNow("later", later.userMessageId);
    assert.ok(slugs.every((slug) => engine.isRunning(slug)));
    finish("p1");
    await until(() => engine.isRunning("later"));
    assert.equal(engine.isRunning("late"), false);
    finish("p0");
    await until(() => engine.isRunning("late"));
  } finally { await close(); }
});

test("run now and cancel only touch their own project", async () => {
  const { engine, until, close } = setup();
  try {
    await engine.send("alpha", "a1", {});
    await engine.send("beta", "b1", {});
    const { userMessageId } = await engine.send("alpha", "a2", {});
    engine.sendQueuedNow("alpha", userMessageId);
    await until(() => statuses(engine, "alpha").at(-2) === "user:a2:");
    assert.ok(engine.isRunning("beta"));
    engine.cancel("alpha");
    await until(() => !engine.isRunning("alpha"));
    assert.ok(engine.isRunning("beta"));
  } finally { await close(); }
});

test("a message removed while its agent is looked up never starts", async () => {
  const { engine, until, finish, close } = setup();
  try {
    await engine.send("alpha", "a1", {});
    const { userMessageId } = await engine.send("alpha", "a2", {});
    const resolve = engine.resolveAgent;
    let release;
    engine.resolveAgent = async (...args) => { await new Promise((r) => { release = r; }); return resolve(...args); };
    finish("a1");
    await until(() => release);
    assert.equal(engine.canStart("alpha"), false);
    engine.removeQueued("alpha", userMessageId);
    release();
    await until(() => engine.isIdle());
    assert.deepEqual(statuses(engine, "alpha"), ["user:a1:", "assistant::done"]);
  } finally { await close(); }
});

test("creating a project moves its own conversation, not another running one", async () => {
  const { engine, close } = setup();
  try {
    await engine.send("other", "o1", {});
    await engine.send("alpha", "a1", {});
    await engine.send("alpha", "a2", {});
    engine.saveSession("alpha", "codex", "session-a");
    assert.equal(engine.moveRunningTurn("missing", "created"), false);
    assert.equal(engine.moveRunningTurn("alpha", "created"), true);
    assert.ok(engine.isRunning("created") && engine.isRunning("other") && !engine.isRunning("alpha"));
    assert.deepEqual(statuses(engine, "created"), ["user:a1:", "assistant::running", "user:a2:queued"]);
    // The moved turn still uses its session: the old project must not resume it.
    assert.equal(engine.history("created").sessionId, "session-a");
    assert.equal(engine.history("alpha").sessionId, null);
    let started;
    engine.startProcess = (_slug, _agent, _path, _settings, prompt, _images, _assistant, sessionId) => { started = { prompt, sessionId }; };
    await engine.send("alpha", "a3", {});
    assert.equal(started.sessionId, null);
    assert.match(started.prompt, /<earlier-conversation>[\s\S]*created the project/);
  } finally { await close(); }
});

test("a queued message that can't start doesn't hold up other projects", async () => {
  const { engine, until, finish, close } = setup();
  try {
    for (const slug of ["p0", "p1", "p2", "broken", "fine"]) await engine.send(slug, slug, {});
    const save = engine.save;
    engine.save = function (slug, ...rest) {
      if (slug === "broken") throw new Error("disk full");
      return save.call(this, slug, ...rest);
    };
    finish("p0");
    await until(() => engine.isRunning("fine"));
    assert.equal(engine.isRunning("broken"), false);
  } finally { await close(); }
});
