import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { findChrome, launchChrome } from "./helpers/chrome.mjs";

test("one picker sets the agent, an exact model and the thinking level", { skip: !findChrome(), timeout: 120_000 }, async () => {
  const root = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
  const bundle = await build({
    entryPoints: [`${root}/tests/fixtures/agent-picker-page.tsx`], bundle: true, write: false, format: "esm", platform: "browser",
    jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" }, alias: { "@": root },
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
    await page.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
    const wait = () => page.evaluate("new Promise((r) => setTimeout(r, 120))");
    const radio = async (group, label) => {
      await page.evaluate(`(() => { const item = [...document.querySelectorAll('[role=radiogroup][aria-label="${group}"] [role=radio]')].find((el) => el.textContent.startsWith(${JSON.stringify(label)})); if (!item) throw new Error("no ${label}: " + document.body.innerText); item.click(); })()`);
      await wait();
    };
    const key = async (name, code) => {
      for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: code });
      await wait();
    };
    const picked = () => page.evaluate("window.picked");
    const trigger = "document.querySelector('[data-slot=popover-trigger]')";
    await wait();
    await page.evaluate(`${trigger}.focus()`);
    await key(" ", 32);
    assert.ok(await page.evaluate("Boolean(document.querySelector('[data-slot=popover-content]'))"), "Space opens it");
    await radio("Model", "Opus 5.6");
    await radio("Thinking level", "Medium");
    assert.deepEqual(await picked(), { id: "claude", model: "claude-opus-5-6", effort: "medium" });
    assert.match(await page.evaluate(`${trigger}.textContent`), /Claude.*Opus 5\.6 · Medium/);
    if (process.env.PICKER_SHOT) writeFileSync(process.env.PICKER_SHOT, Buffer.from((await page.send("Page.captureScreenshot")).data, "base64"));

    // Search, then the keyboard: Enter takes the first match, the arrow goes into the list.
    await page.evaluate("document.querySelector('[aria-label=\"Search models\"]').focus()");
    await page.send("Input.insertText", { text: "sonnet 5.5" });
    await key("Enter", 13);
    assert.equal((await picked()).model, "claude-sonnet-5-5");
    // From an empty search the arrow starts at the current choice.
    await page.evaluate("document.querySelector('[aria-label=\"Search models\"]').select()");
    await key("Backspace", 8);
    await key("ArrowDown", 40);
    assert.equal(await page.evaluate("document.activeElement.textContent"), "Sonnet 5.5");
    assert.equal((await picked()).model, "claude-sonnet-5-5");
    for (const [name, code, index, level] of [[" ", 32, -1, "max"], ["Enter", 13, 2, "medium"]]) {
      await page.evaluate(`[...document.querySelectorAll('[aria-label="Thinking level"] [role=radio]')].at(${index}).focus()`);
      await key(name, code);
      assert.equal((await picked()).effort, level);
    }
    assert.deepEqual(await page.evaluate("window.shortcuts"), [], "the studio's shortcuts stay out of it");

    await radio("Agent", "Codex");
    assert.deepEqual(await picked(), { id: "codex", model: null, effort: null });
    assert.equal(await page.evaluate("document.querySelector('[aria-label=\"Search models\"]').value"), "");
    // A long list scrolls in the shadcn scroll area, not with the browser's scrollbar.
    const list = await page.evaluate(`(() => { const view = document.querySelector('[aria-label="Model"]').closest('[data-slot=scroll-area-viewport]'); view.scrollTop = 9999; return { scrolled: view.scrollTop, native: view.offsetWidth - view.clientWidth, bar: Boolean(view.parentElement.querySelector('[data-slot=scroll-area-thumb]')) }; })()`);
    assert.ok(list.scrolled > 0 && list.native === 0 && list.bar, JSON.stringify(list));
    await wait();
    if (process.env.PICKER_SHOT) writeFileSync(process.env.PICKER_SHOT.replace(".png", "-long.png"), Buffer.from((await page.send("Page.captureScreenshot")).data, "base64"));
    await radio("Model", "GPT B");
    assert.equal(await page.evaluate("document.querySelectorAll('[aria-label=\"Thinking level\"] [role=radio]').length"), 2);
    await radio("Agent", "Claude");
    assert.deepEqual(await picked(), { id: "claude", model: "claude-sonnet-5-5", effort: "medium" });

    // Fits a phone-sized window.
    await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 700, deviceScaleFactor: 1, mobile: false });
    await wait();
    const box = await page.evaluate("document.querySelector('[data-slot=popover-content]').getBoundingClientRect().toJSON()");
    assert.ok(box.left >= 0 && box.right <= 360, JSON.stringify(box));
    if (process.env.PICKER_SHOT) writeFileSync(process.env.PICKER_SHOT.replace(".png", "-small.png"), Buffer.from((await page.send("Page.captureScreenshot")).data, "base64"));
  } finally {
    await chrome.close();
    server.close();
  }
});
