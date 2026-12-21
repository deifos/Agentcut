import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { findChrome, launchChrome } from "./helpers/chrome.mjs";

test("playback survives a rebuild and a format change, but not opening another project", { skip: !findChrome(), timeout: 120_000 }, async () => {
  const root = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
  const bundle = await build({
    entryPoints: [`${root}/tests/fixtures/playback-page.tsx`], bundle: true, write: false, format: "esm", platform: "browser",
    jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" }, alias: { "@": root }, logLevel: "error",
  });
  const server = createServer((req, res) => {
    res.setHeader("content-type", req.url === "/page.js" ? "text/javascript" : "text/html");
    res.end(req.url === "/page.js" ? bundle.outputFiles[0].text : '<!doctype html><div id="root"></div><script type="module" src="/page.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const chrome = await launchChrome();
  try {
    const errors = [];
    const page = await chrome.open(`http://127.0.0.1:${server.address().port}/`, { onConsole: (type, message) => { if (type === "exception") errors.push(message); } });
    const run = async (call) => { await page.evaluate(call); await page.evaluate("new Promise((r) => setTimeout(r, 300))"); return page.evaluate("api.state()"); };
    const on = { playing: true, player: true };
    const off = { playing: false, player: false };
    assert.deepEqual(await run("void 0"), off, errors.join("\n"));
    assert.deepEqual(await run("api.play()"), on);
    assert.deepEqual(await run("api.load('alpha', 2)"), on, "rebuild");
    assert.deepEqual(await run("api.variant('mobile')"), on, "format change");
    assert.ok((await page.evaluate("api.frame()")) > 0);
    assert.equal((await run("api.open('beta')")).playing, false);
    assert.equal(await page.evaluate("api.frame()"), 0, "another project opens at its start");
    assert.deepEqual(await run("api.load('beta', 3)"), off, "another project stays paused");
    await run("api.open('alpha')");
    assert.deepEqual(await run("api.load('alpha', 4)"), off, "so does the first one when it's opened again");
    // A frame check waiting for its project to be opened doesn't hold up the open project's.
    await page.evaluate("void api.capture('beta')");
    assert.doesNotMatch(await page.evaluate("Promise.race([api.capture('alpha'), new Promise((r) => setTimeout(r, 3000, 'still running'))])"), /still running/i);
  } finally {
    await chrome.close();
    server.close();
  }
});
