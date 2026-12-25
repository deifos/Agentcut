import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createCut,
  readCanvas,
} from "../packages/agentcut/src/studio/canvas.ts";
import {
  createProject,
  readProjectState,
  deleteProject,
  listProjects,
  writeLayers,
} from "../packages/agentcut/src/studio/projects.ts";
import { workspacePaths } from "../packages/agentcut/src/studio/workspace.ts";

test("Canvas keeps cuts independent and reuses media across clips and versions", async (t) => {
  const paths = workspacePaths(mkdtempSync(join(tmpdir(), "agentcut-canvas-")));
  t.after(() => rmSync(paths.root, { recursive: true, force: true }));
  mkdirSync(paths.library, { recursive: true });
  const { slug } = createProject(paths, { name: "Episode" });
  for (const name of ["a.mp4", "b.mp4"])
    writeFileSync(join(paths.projects, slug, "assets", name), name);
  const original = readCanvas(paths, slug);
  assert.ok(original.sources.every(source => !source.recording));
  const [a, b] = original.sources;
  const create = (name, segments) =>
    createCut(paths, { project: slug, name, kind: "clip", segments });
  const [first, second] = await Promise.all([
    create("Story", [
      { source: b.id, start: 32, end: 35 },
      { source: a.id, start: 4, end: 11 },
    ]),
    create("Advice", [{ source: a.id, start: 9, end: 10 }]),
  ]);
  const story = readProjectState(paths, first.slug);
  assert.deepEqual(story.issues, []);
  assert.equal(story.project.durationInFrames, 300);
  const [hook, context] = story.layers.tracks[0].clips;
  assert.deepEqual(
    [hook.from, hook.trimStart, context.from, context.trimStart],
    [0, 960, 90, 120],
  );
  assert.equal(
    readFileSync(join(paths.library, hook.src.slice(8)), "utf8"),
    "b.mp4",
  );
  assert.equal(
    context.src,
    readProjectState(paths, second.slug).layers.tracks[0].clips[0].src,
  );
  const alt = await createCut(paths, {
    project: first.slug,
    name: "Short opening",
    kind: "version",
  });
  const board = readCanvas(paths, alt.slug);
  assert.equal(board.sources.length, 2);
  assert.ok(board.sources.every(source => source.recording));
  assert.equal(board.cuts.length, 4);
  assert.equal(board.cuts.find((c) => c.slug === alt.slug).clip, first.slug);
  assert.deepEqual(
    board.cuts.find((c) => c.slug === first.slug).sources.sort(),
    [a.id, b.id].sort(),
  );
  writeLayers(paths, alt.slug, { version: 1, tracks: [], markers: [] }, null);
  assert.deepEqual(readProjectState(paths, first.slug).layers, story.layers);
  await assert.rejects(
    create("Invalid", [{ source: "missing", start: 0, end: 1 }]),
  );
  assert.equal(readCanvas(paths, slug).cuts.length, 4);
  rmSync(join(paths.library, hook.src.slice(8)));
  await assert.rejects(create("Missing recording", [{ source: b.id, start: 0, end: 1 }]), /missing from the library/);
  assert.equal(readCanvas(paths, slug).cuts.length, 4);
  deleteProject(paths, slug);
  createProject(paths, { name: "Episode" });
  assert.equal(readCanvas(paths, slug).cuts.length, 1);
  assert.equal(readCanvas(paths, first.slug).cuts.length, 3);
});

test("A request for several videos gets one blank canvas video each, with the shared assets", async (t) => {
  const paths = workspacePaths(mkdtempSync(join(tmpdir(), "agentcut-series-")));
  t.after(() => rmSync(paths.root, { recursive: true, force: true }));
  mkdirSync(paths.library, { recursive: true });
  const { slug } = createProject(paths, { name: "Episode 1" });
  writeFileSync(join(paths.projects, slug, "assets", "hero.png"), "hero");
  const episodes = [];
  for (const name of ["Episode 2", "Episode 3"])
    episodes.push(await createCut(paths, { project: slug, name, kind: "clip", reuseAssets: true }));
  const board = readCanvas(paths, slug);
  assert.deepEqual(board.cuts.map((cut) => cut.title).sort(), ["Episode 1", "Episode 2", "Episode 3"]);
  for (const episode of episodes) {
    const cut = board.cuts.find((entry) => entry.slug === episode.slug);
    // Its own card on the canvas, not a copy of the first video.
    assert.equal(cut.clip, episode.slug);
    const state = readProjectState(paths, episode.slug);
    assert.deepEqual(state.issues, []);
    assert.ok(state.layers.tracks.every((track) => track.clips.length === 0));
    assert.equal(readFileSync(join(paths.projects, episode.slug, "assets", "hero.png"), "utf8"), "hero");
  }
});

test("A canvas read follows files as they change and takes its picture from the newest render", async (t) => {
  const paths = workspacePaths(mkdtempSync(join(tmpdir(), "agentcut-canvas-")));
  t.after(() => rmSync(paths.root, { recursive: true, force: true }));
  mkdirSync(paths.library, { recursive: true });
  const { slug } = createProject(paths, { name: "Series" });
  const other = createProject(paths, { name: "Somewhere else" }).slug;
  const second = (await createCut(paths, { project: slug, name: "Episode 2", kind: "clip" })).slug;
  const titles = () => readCanvas(paths, slug).cuts.map((cut) => cut.title).sort();
  assert.deepEqual(titles(), ["Episode 2", "Series"]);
  assert.ok(!readCanvas(paths, slug).cuts.some((cut) => cut.slug === other));

  // The helper remembers small files between reads: a changed file must still be read again.
  const file = join(paths.projects, second, "project.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), name: "Episode two" }));
  assert.deepEqual(titles(), ["Episode two", "Series"]);
  assert.equal(listProjects(paths).find((project) => project.slug === second).name, "Episode two");

  // A video with no footage shows its newest render.
  const renders = join(paths.projects, second, "renders");
  mkdirSync(renders, { recursive: true });
  writeFileSync(join(renders, "old.mp4"), "old");
  writeFileSync(join(renders, "new.mp4"), "new");
  utimesSync(join(renders, "old.mp4"), new Date(2020, 0, 1), new Date(2020, 0, 1));
  const cut = readCanvas(paths, slug).cuts.find((entry) => entry.slug === second);
  assert.deepEqual(cut.poster, { project: second, path: "renders/new.mp4", seconds: 1 });

  // A video that leaves the canvas, or is deleted, leaves the next read.
  const membership = join(paths.projects, second, ".studio", "canvas.json");
  const member = JSON.parse(readFileSync(membership, "utf8"));
  writeFileSync(membership, JSON.stringify({ ...member, group: "another-canvas" }));
  assert.deepEqual(titles(), ["Series"]);
  writeFileSync(membership, JSON.stringify(member));
  assert.deepEqual(titles(), ["Episode two", "Series"]);
  writeFileSync(membership, "not json");
  assert.deepEqual(titles(), ["Series"]);
  assert.ok(listProjects(paths).some((project) => project.slug === second), "a damaged project stays in the list");
  deleteProject(paths, second);
  assert.deepEqual(titles(), ["Series"]);
  assert.ok(!listProjects(paths).some((project) => project.slug === second));
});
