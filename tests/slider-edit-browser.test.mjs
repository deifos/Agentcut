import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { findChrome, launchChrome } from "./helpers/chrome.mjs";

test("a slider edit always ends with one commit, by arrow key or drag", { skip: !findChrome(), timeout: 120_000 }, async () => {
  const root = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
  const bundle = await build({
    entryPoints: [`${root}/tests/fixtures/slider-edit-page.tsx`], bundle: true, write: false, format: "esm", platform: "browser",
    jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" }, alias: { "@": root }, logLevel: "error",
  });
  const css = (await postcss([tailwind()]).process(readFileSync(`${root}/app/globals.css`, "utf8"), { from: `${root}/app/globals.css` })).css;
  const files = { "/page.js": ["text/javascript", bundle.outputFiles[0].text], "/style.css": ["text/css", css] };
  const server = createServer((req, res) => {
    const [type, body] = files[req.url] ?? ["text/html", '<!doctype html><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/page.js"></script>'];
    res.setHeader("content-type", type);
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const chrome = await launchChrome();
  try {
    const page = await chrome.open(`http://127.0.0.1:${server.address().port}/`);
    const wait = () => page.evaluate("new Promise((r) => setTimeout(r, 120))");
    const shown = () => page.evaluate("Number(document.querySelector('[role=slider]').getAttribute('aria-valuenow'))");
    const events = () => page.evaluate("window.events.splice(0)");
    await wait();

    await page.evaluate("document.querySelector('[role=slider]').focus()");
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    await wait();
    assert.deepEqual(await events(), ["preview 6", "commit 6"]);
    // An undo changes the value from outside, and the slider must follow it.
    await page.evaluate("window.setValue(5)");
    await wait();
    assert.equal(await shown(), 5);

    const box = await page.evaluate("(() => { const r = document.querySelector('[data-slot=slider]').getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, width: r.width }; })()");
    const mouse = (type, part) => page.send("Input.dispatchMouseEvent", { type, x: box.x + box.width * part, y: box.y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
    const drag = async (...parts) => {
      await mouse("mousePressed", parts[0]);
      for (const part of parts.slice(1)) { await mouse("mouseMoved", part); await wait(); }
      await mouse("mouseReleased", parts.at(-1));
      await wait();
      return (await events()).filter((event) => event.startsWith("commit"));
    };
    assert.deepEqual(await drag(0.5, 0.8), ["commit 8"]);
    await page.evaluate("window.setValue(5)");
    await wait();
    assert.deepEqual(await drag(0.5, 0.8, 0.5), ["commit 5"], "back where it started");
    await page.evaluate("window.setValue(2)");
    await wait();
    assert.equal(await shown(), 2);
  } finally {
    await chrome.close();
    server.closeAllConnections();
    server.close();
  }
});
