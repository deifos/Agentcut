import assert from "node:assert/strict";
import { test } from "node:test";
import { ownsKey } from "../lib/studio/keyboard.ts";

const on = (key, tagName, role, slot) =>
  ownsKey({ key, target: { tagName, dataset: { slot }, getAttribute: (name) => (name === "role" ? role ?? null : null) } });

test("a focused control keeps the keys it uses, the studio keeps the rest", () => {
  assert.equal(on(" ", "TEXTAREA"), true);
  assert.equal(on(" ", "BUTTON", "checkbox"), true);
  assert.equal(on(" ", "BUTTON", "switch"), true);
  assert.equal(on("ArrowLeft", "SPAN", "slider", "slider-thumb"), true);
  assert.equal(on(" ", "SPAN", "slider", "slider-thumb"), false);
  assert.equal(on(" ", "BUTTON"), false);
  assert.equal(on("ArrowLeft", "DIV"), false);
  assert.equal(ownsKey({ key: " ", target: null }), false);
});
