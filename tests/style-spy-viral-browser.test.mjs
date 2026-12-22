import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { findChrome, launchChrome } from "./helpers/chrome.mjs";

test(
  "Style Spy modal supports Paste a link + What's viral tabs on desktop and mobile, preserves state, previews, and sends Make my version",
  { skip: !findChrome(), timeout: 120000 },
  async () => {
    const root = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
    const bundle = await build({
      entryPoints: [`${root}/tests/fixtures/style-spy-viral-page.tsx`],
      outfile: "page.js",
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
      alias: { "@": root },
    });
    const css = (
      await postcss([tailwind()]).process(readFileSync(`${root}/app/globals.css`, "utf8"), {
        from: `${root}/app/globals.css`,
      })
    ).css;
    const js = bundle.outputFiles.find((f) => f.path.endsWith(".js")).text;
    const server = createServer((req, res) => {
      res.setHeader(
        "content-type",
        req.url === "/page.js" ? "text/javascript" : req.url === "/style.css" ? "text/css" : "text/html",
      );
      res.end(
        req.url === "/page.js"
          ? js
          : req.url === "/style.css"
            ? css
            : '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script type="module" src="/page.js"></script></body></html>',
      );
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    let chrome;
    try {
      chrome = await launchChrome();
      const page = await chrome.open(`http://127.0.0.1:${server.address().port}/`, {
        onConsole: (type, message) => {
          if (type === "exception" || type === "error") console.error(message);
        },
      });
      await page.send("Page.bringToFront");
      await page.send("Emulation.setDeviceMetricsOverride", {
        width: 1280,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });

      // Wait for Style Spy dialog (and its 200ms open animation to settle)
      await page.evaluate(
        `(async()=>{const d=Date.now()+8000;while(!document.querySelector('[role="dialog"]')){if(Date.now()>d)throw new Error('Dialog did not mount');await new Promise(r=>setTimeout(r,30))}})()`,
      );
      await page.evaluate("new Promise(r=>setTimeout(r,260))");

      // 1. Compact width on Paste a link tab, existing Clone toggle preserved
      const pasteWidth = await page.evaluate(`document.querySelector('[role="dialog"]').getBoundingClientRect().width`);
      assert.ok(pasteWidth <= 500, `Paste a link tab stays compact (${pasteWidth}px)`);
      const hasCloneToggle = await page.evaluate(
        `[...document.querySelectorAll('button')].some(b => b.textContent.includes('Clone the video'))`,
      );
      assert.equal(hasCloneToggle, true);

      async function clickEl(selectorExpr) {
        const pt = await page.evaluate(`(() => {
          const el = ${selectorExpr};
          if (!el) throw new Error('Element not found: ' + ${JSON.stringify(selectorExpr)});
          el.scrollIntoView({ block: 'center', inline: 'center' });
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
        await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
        await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
      }

      // 2. Switch to What's viral -> expands wider on desktop & shows Connect Monid without API key inputs
      await clickEl(`[...document.querySelectorAll('[role="tab"]')].find(t => t.textContent.includes("What's viral"))`);
      await page.evaluate("new Promise(r=>setTimeout(r,300))");
      const diag = await page.evaluate(`(() => {
        const d = document.querySelector('[role="dialog"]');
        const cs = getComputedStyle(d);
        const tab = [...document.querySelectorAll('[role="tab"]')].find(t => t.textContent.includes("What's viral"));
        return { innerWidth: window.innerWidth, width: d.getBoundingClientRect().width, maxWidth: cs.maxWidth, tabState: tab?.getAttribute('data-state') };
      })()`);
      assert.ok(diag.width > 700, `What's viral expands to wider gallery layout (${JSON.stringify(diag)})`);

      const disconnectedCheck = await page.evaluate(`(() => {
        const text = document.querySelector('[role="dialog"]').innerText;
        const signup = [...document.querySelectorAll('a')].find(a => a.href.includes('app.monid.ai/?aid=6SFIUG4I'));
        return {
          hasConnect: text.includes('Connect Monid'),
          hasNoApiKey: !/api key/i.test(text),
          hasSignupLink: Boolean(signup),
        };
      })()`);
      assert.deepEqual(disconnectedCheck, { hasConnect: true, hasNoApiKey: true, hasSignupLink: true });

      // 3. Click Connect Monid -> auto-updates via studio.monid event
      await page.evaluate(
        `[...document.querySelectorAll('button')].find(b => b.textContent.includes('Connect Monid')).click()`,
      );
      await page.evaluate(
        `(async()=>{const d=Date.now()+4000;while(!document.querySelector('[aria-label="Search TikTok topic"]')){if(Date.now()>d)throw new Error('Did not transition to connected');await new Promise(r=>setTimeout(r,30))}})()`,
      );

      await clickEl(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Show optional filters'))`);
      await clickEl(`document.querySelector('[role="switch"]')`);
      assert.equal(await page.evaluate(`document.querySelectorAll('select:not([aria-hidden])').length`), 0);
      // 4. Search Dubai chocolate with 10M min views and 100K max followers
      await page.evaluate(`(() => {
        const setVal = (sel, val) => {
          const el = document.querySelector(sel);
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(el, val);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        setVal('[aria-label="Search TikTok topic"]', 'Dubai chocolate');
        setVal('[aria-label="Minimum views"]', '10M');
        setVal('[aria-label="Maximum creator followers"]', '100K');
      })()`);
      await page.evaluate(
        `[...document.querySelectorAll('button[type="submit"]')].find(b => b.textContent.trim() === 'Search').click()`,
      );
      await page.evaluate(
        `(async()=>{const d=Date.now()+4000;while(!document.querySelector('article')){if(Date.now()>d)throw new Error('Result card did not render');await new Promise(r=>setTimeout(r,30))}})()`,
      );

      const searchSent = await page.evaluate(`window.__test.getLastSearch()`);
      assert.equal(searchSent.query, "Dubai chocolate");
      assert.equal(searchSent.minViews, 10_000_000);
      assert.equal(searchSent.maxFollowers, 100_000);

      // 5. Switch to Paste a link and back -> query, filters, and result cards preserved
      await clickEl(`[...document.querySelectorAll('[role="tab"]')].find(t => t.textContent.includes('Paste a link'))`);
      await page.evaluate("new Promise(r=>setTimeout(r,100))");
      await clickEl(`[...document.querySelectorAll('[role="tab"]')].find(t => t.textContent.includes("What's viral"))`);
      await page.evaluate("new Promise(r=>setTimeout(r,100))");
      const preserved = await page.evaluate(`({
        query: document.querySelector('[aria-label="Search TikTok topic"]').value,
        cards: document.querySelectorAll('article').length,
      })`);
      assert.deepEqual(preserved, { query: "Dubai chocolate", cards: 1 });

      // 6. Mobile viewport check (390x844): modal stays within viewport width with no horizontal overflow
      await page.send("Emulation.setDeviceMetricsOverride", {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await page.evaluate("new Promise(r=>setTimeout(r,100))");
      const mobileBounds = await page.evaluate(`(() => {
        const r = document.querySelector('[role="dialog"]').getBoundingClientRect();
        return { left: r.left, right: r.right, width: r.width, height: r.height };
      })()`);
      assert.ok(mobileBounds.left >= 0 && mobileBounds.right <= 390.5, `Mobile dialog fits 390px (${JSON.stringify(mobileBounds)})`);

      // Back to desktop for preview + Make my version flow
      await page.send("Emulation.setDeviceMetricsOverride", {
        width: 1280,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await page.evaluate("new Promise(r=>setTimeout(r,60))");

      // 7. Click card thumbnail -> in-modal TikTok embed preview
      await page.evaluate(`document.querySelector('article button[aria-label^="Preview video"]').click()`);
      await page.evaluate("new Promise(r=>setTimeout(r,80))");
      const iframeSrc = await page.evaluate(`document.querySelector('iframe')?.getAttribute('src') ?? ''`);
      assert.match(iframeSrc, /^https:\/\/www\.tiktok\.com\/player\/v1\/7300000000000000001/);

      // 8. Click Make my version -> imports, analyzes, shows 3 checked aspects, uncheck Structure, submit
      await page.evaluate(
        `[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.includes('Make my version')).click()`,
      );
      await page.evaluate(
        `(async()=>{const d=Date.now()+4000;while(document.querySelectorAll('[role="dialog"] [role="checkbox"]').length !== 3){if(Date.now()>d)throw new Error('Aspect checkboxes did not render');await new Promise(r=>setTimeout(r,30))}})()`,
      );
      const checkedStates = await page.evaluate(
        `[...document.querySelectorAll('[role="dialog"] [role="checkbox"]')].map(c => c.getAttribute('aria-checked') === 'true')`,
      );
      assert.deepEqual(checkedStates, [true, true, true], "All three aspects default to selected");

      // Uncheck Narrative structure (2nd checkbox) and submit
      await page.evaluate(`document.querySelectorAll('[role="dialog"] [role="checkbox"]')[1].click()`);
      await page.evaluate("new Promise(r=>setTimeout(r,40))");
      await page.evaluate(
        `[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === 'Make my version').click()`,
      );
      await page.evaluate("new Promise(r=>setTimeout(r,80))");
      const sent = await page.evaluate(`window.__test.getLastPrompt()`);
      assert.match(sent, /Selected aspects to apply: Hook, Editing style \(do NOT force Narrative structure\)/);
      assert.match(sent, /assets\/references\/ref-1\/video\.mp4/);
      assert.match(sent, /assets\/references\/ref-1\/recipe\.json/);
    } finally {
      await chrome?.close();
      server.closeAllConnections();
      server.close();
    }
  },
);
