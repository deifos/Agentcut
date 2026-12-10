import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { phonePageOrigin } from "../lib/studio/phone-link.ts";
import {
  phoneUploadFingerprint,
  resumePhoneUpload,
} from "../lib/studio/phone-upload.ts";
import { validatePhoneManifest } from "../packages/agentcut/src/studio/phone-protocol.ts";
import {
  createProject,
  projectDir,
} from "../packages/agentcut/src/studio/projects.ts";
import { workspacePaths } from "../packages/agentcut/src/studio/workspace.ts";

test("localhost pairing uses the configured phone site or the matching hosted frontend", () => {
  assert.equal(
    phonePageOrigin("http://localhost:3000", "https://share.vladpalacio.com"),
    "https://agentcut.synteq.app",
  );
  assert.equal(
    phonePageOrigin(
      "http://127.0.0.1:3000",
      "https://relay.example",
      "https://studio.example",
    ),
    "https://studio.example",
  );
  assert.equal(
    phonePageOrigin("https://studio.example", "https://relay.example"),
    "https://studio.example",
  );
  assert.throws(
    () => phonePageOrigin("http://localhost:3000", "https://relay.example"),
    /custom transfer service/,
  );
  for (const origin of [
    "http://studio.example",
    "https://localhost",
    "https://user:password@studio.example",
  ])
    assert.throws(
      () =>
        phonePageOrigin(
          "http://localhost:3000",
          "https://relay.example",
          origin,
        ),
      /HTTPS address/,
    );
});

test("an upload started before the update keeps its job ID, settings, and legacy protocol", () => {
  const files = [{ name: "clip.mov", size: 123, lastModified: 456 }];
  const pending = {
    id: "existing-job",
    fingerprint: "connection:clip.mov:123:456",
    prompt: "Original request",
    editing: { mode: "cleanup", style: "clean", resolution: "720p" },
  };
  const resumed = resumePhoneUpload(pending, "connection", files);
  assert.deepEqual(resumed, { ...pending, version: 1 });
  assert.equal(resumePhoneUpload(pending, "another-connection", files), null);
  assert.equal(
    resumePhoneUpload(pending, "connection", [{ ...files[0], size: 124 }]),
    null,
  );
});

test("batch retries retain their protocol and only match the same files in the same order", () => {
  const files = [
    { name: "clip.mov", size: 123, lastModified: 456 },
    { name: "photo.png", size: 5, lastModified: 789 },
  ];
  const pending = {
    id: "batch-job",
    fingerprint: phoneUploadFingerprint("connection", files),
    prompt: "Original request",
    version: 2,
  };
  assert.deepEqual(resumePhoneUpload(pending, "connection", files), pending);
  assert.equal(
    resumePhoneUpload(pending, "connection", [...files].reverse()),
    null,
  );
  assert.equal(
    resumePhoneUpload(pending, "connection", files.slice(0, 1)),
    null,
  );
});

for (const [width, height, expected] of [
  [8064, 6048, [7680, 5760]],
  [1, 1, [16, 16]],
  [8192, 1, [7680, 16]],
]) {
  test(`photo ${width}x${height} creates a valid project while preserving original source dimensions`, (t) => {
    const root = mkdtempSync(join(tmpdir(), "agentcut-phone-photo-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const asset = {
      name: "photo.jpg",
      bytes: 10,
      extension: "jpg",
      kind: "image",
      width,
      height,
      duration: 0,
    };
    const manifest = validatePhoneManifest(
      {
        version: 2,
        name: "Photo project",
        prompt: "",
        bytes: 10,
        assets: [asset],
      },
      10,
    );
    const paths = workspacePaths(root);
    const { slug } = createProject(paths, {
      name: manifest.name,
      fps: 30,
      durationInFrames: Math.ceil(manifest.duration * 30),
      variants: { main: { width: manifest.width, height: manifest.height } },
      defaultVariant: "main",
      background: "#000000",
    });
    const project = JSON.parse(
      readFileSync(join(projectDir(paths, slug), "project.json"), "utf8"),
    );
    assert.deepEqual(
      [project.variants.main.width, project.variants.main.height],
      expected,
    );
    assert.deepEqual(manifest.assets[0], asset);
  });
}
