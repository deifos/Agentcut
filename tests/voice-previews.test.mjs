import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { KOKORO_VOICES } from "../packages/agentcut/src/studio/voice/kokoro-catalog.ts";

test("included local voice samples ship as valid WAV files", () => {
  for (const voice of KOKORO_VOICES) {
    const audio = readFileSync(new URL(`../public${voice.fallbackPreviewUrl}`, import.meta.url));
    assert.equal(audio.toString("ascii", 0, 4), "RIFF");
    assert.ok(audio.length > 1000);
  }
});
