import assert from "node:assert/strict";
import test from "node:test";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { openWebUrl, revealFile } from "../packages/agentcut/src/studio/reveal.ts";

test("folder launch is visible and reports a failed launcher", async (t) => {
  let failure = false;
  let detached = 0;
  const calls = [];
  t.mock.method(childProcess, "spawn", (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.unref = () => detached++;
    queueMicrotask(() => child.emit(failure ? "error" : "spawn", failure ? new Error("launcher unavailable") : undefined));
    return child;
  });
  syncBuiltinESMExports();
  try {
    await revealFile(tmpdir());
    assert.equal(calls[0].options.windowsHide, false);
    assert.equal(detached, 1);
    failure = true;
    await assert.rejects(revealFile(tmpdir()), /launcher unavailable/);
    assert.equal(detached, 1);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("openWebUrl avoids explorer.exe for OAuth URLs on Windows and never interpolates URL into command", async (t) => {
  const calls = [];
  t.mock.method(childProcess, "spawn", (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.unref = () => {};
    queueMicrotask(() => child.emit("spawn"));
    return child;
  });
  syncBuiltinESMExports();
  try {
    const oauthUrl = "https://clerk.app.monid.ai/oauth/authorize?response_type=code&client_id=abc&redirect_uri=http%3A%2F%2F127.0.0.1%3A32118%2Fstudio%2Fmonid%2Fcallback&state=xyz&code_challenge=123&code_challenge_method=S256";
    await openWebUrl(oauthUrl);
    assert.equal(calls.length, 1);
    if (process.platform === "win32") {
      assert.equal(calls[0].command, "powershell.exe");
      assert.ok(!calls[0].args.some((arg) => arg.includes("clerk.app.monid.ai")));
      assert.equal(calls[0].options.env.AGENTCUT_OPEN_URL, oauthUrl);
      assert.equal(calls[0].options.windowsHide, true);
    } else {
      assert.ok(calls[0].args.includes(oauthUrl));
    }
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
