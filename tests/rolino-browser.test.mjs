import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { build } from "esbuild";
import { findChrome, launchChrome } from "./helpers/chrome.mjs";

test("Rolino prepares a prompt for the selected file without sending it", { skip: !findChrome() }, async () => {
  const bundle = await build({
    stdin: { loader: "jsx", resolveDir: process.cwd(), contents: `
      import { createRoot } from "react-dom/client";
      import { McpDialog } from "./components/studio/McpDialog";
      import { StudioAgentContext } from "./components/studio/StudioAgent";
      const root = createRoot(document.querySelector("main"));
      window.calls = [];
      const getBridge = () => ({ request: async (method, args) => {
        calls.push(method);
        return [{ name: "rolino", enabled: !!args.enabled }];
      }});
      window.draw = paths => root.render(
        <StudioAgentContext.Provider value={{ id: "claude", name: "Claude", product: "Claude Code", found: true }}>
          <McpDialog project="test" paths={paths} supported getBridge={getBridge} canRender
            onRender={() => calls.push("export")} onDraft={path => calls.push(path)} onClose={() => {}} />
        </StudioAgentContext.Provider>
      );
      window.clickText = text => [...document.querySelectorAll("button")].find(b => b.textContent.includes(text)).click();
      draw([]);
    ` },
    bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  });
  const server = createServer((req, res) => {
    if (req.url === "/test.js") {
      res.setHeader("content-type", "text/javascript");
      res.end(bundle.outputFiles[0].contents);
    } else res.end('<!doctype html><main></main><script src="/test.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const chrome = await launchChrome();
  try {
    const page = await chrome.open(`http://127.0.0.1:${server.address().port}/`);
    const wait = () => page.evaluate("new Promise(r => setTimeout(r, 150))");
    await wait();
    await page.evaluate('clickText("Choose format")');
    await page.evaluate('draw(["renders/mobile.mp4", "renders/wide.mp4"])');
    await wait();
    await page.evaluate("document.querySelector('[role=switch]').click()");
    await wait();
    assert.equal(await page.evaluate("document.querySelector('[role=switch]').getAttribute('aria-checked')"), "true");
    await page.evaluate('draw(["renders/new.mp4", "renders/mobile.mp4"])');
    await wait();
    await page.evaluate('clickText("Add prompt")');
    assert.deepEqual(await page.evaluate("calls"), ["studio.mcp.list", "export", "studio.mcp.set", "renders/mobile.mp4"]);
  } finally {
    await chrome.close();
    server.close();
  }
});
