// `npx agentcut` and the desktop app are the same product: AGENTS.md › Two ways to run Agentcut.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const json = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const helper = json("packages/agentcut/package.json");

test("the editor, the npx helper and the app have the same version", () => {
  assert.equal(helper.version, json("package.json").version);
  assert.equal(json("packages/desktop/package.json").version, helper.version);
});

test("the app pins the dependencies the npx helper asks for", () => {
  const pinned = json("packages/desktop/helper-lock.json").packages[""];
  const fix = "Run `npm run stage -- --update-lock` in packages/desktop and commit helper-lock.json.";
  assert.deepEqual(pinned.dependencies, helper.dependencies, fix);
  assert.deepEqual(pinned.optionalDependencies, helper.optionalDependencies, fix);
});
