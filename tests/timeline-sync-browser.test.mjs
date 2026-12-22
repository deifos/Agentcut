import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { findChrome, launchChrome } from "./helpers/chrome.mjs";

test("clips and video length stay together while a trim is being saved", { skip: !findChrome(), timeout: 120_000 }, async () => {
  const root = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
  const bundle = await build({
    entryPoints: [`${root}/tests/fixtures/timeline-sync-page.tsx`], bundle: true, write: false, format: "esm", platform: "browser",
    jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" }, alias: { "@": root }, logLevel: "error",
  });
  const server = createServer((req, res) => {
    const script = req.url === "/page.js";
    res.setHeader("content-type", script ? "text/javascript" : "text/html");
    res.end(script ? bundle.outputFiles[0].text : '<!doctype html><div id="root"></div><script type="module" src="/page.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const chrome = await launchChrome();
  try {
    const page = await chrome.open(`http://127.0.0.1:${server.address().port}/`);
    const wait = (ms) => page.evaluate(`new Promise((r) => setTimeout(r, ${ms}))`);
    // The length is saved at once and the clips 300 ms later: look in between, and after both.
    const expect = async (expected, message) => {
      await wait(150);
      assert.equal((await page.evaluate("window.state()")).shown, expected, `${message}, while saving`);
      await wait(600);
      assert.deepEqual(await page.evaluate("window.state()"), { shown: expected, saved: expected }, `${message}, saved`);
    };
    await expect("0 100 200 / 300", "opened");
    await page.evaluate("window.trim(40)");
    await expect("0 40 140 / 240", "trimmed");
    await page.evaluate("window.undo()");
    await expect("0 100 200 / 300", "undone");
    await page.evaluate("window.redo()");
    await expect("0 40 140 / 240", "redone");

    // An event about something else, while the edit waits to be saved.
    await page.evaluate("window.trim(60); window.disk.project = { ...window.disk.project, name: 'New' }; window.rebuilt()");
    await expect("0 60 160 / 260", "trimmed during another change");

    // The agent's edit replaces a trim that wasn't saved yet, length included.
    await page.evaluate("window.trim(90); window.agentEdit(170)");
    await expect("0 60 170 / 260", "agent edit");

    // A trim the helper refuses goes back to the saved clips and length.
    await page.evaluate("window.disk.refuse = true; window.trim(90)");
    await wait(750);
    await expect("0 60 170 / 260", "refused");
    // The same when reloading failed too: the next event brings the saved version back.
    await page.evaluate("window.disk.offline = true; window.trim(90)");
    await wait(750);
    await page.evaluate("window.disk.offline = false; window.rebuilt()");
    await expect("0 60 170 / 260", "refused, reloaded later");

    // An agent edit wins over a trim being saved, and a trim made while that reloads is kept.
    await page.evaluate("window.disk.refuse = false; window.trim(90)");
    await wait(280);
    await page.evaluate("window.disk.slow = 400; window.agentEdit(180)");
    await wait(250);
    await page.evaluate("window.trim(50)");
    await wait(1200);
    const { shown, saved } = await page.evaluate("window.state()");
    assert.equal(shown, saved, "trim during a reload");
  } finally {
    await chrome.close();
    server.closeAllConnections();
    server.close();
  }
});
