import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { tempDir } from "./helpers/temp.mjs";
import { workspacePaths } from "../packages/agentcut/src/studio/workspace.ts";
import {
  createProject,
  readProjectState,
} from "../packages/agentcut/src/studio/projects.ts";
import { StudioHost, sameBuild } from "../packages/agentcut/src/studio/host.ts";
test("snapshot reuses the bundle and awaits a pending build without changing the page session", async () => {
  const paths = workspacePaths(
      tempDir(join(tmpdir(), "agentcut-export-snapshot-")),
    ),
    { slug } = createProject(paths, { name: "Snapshot" });
  let builds = 0;
  const original = {
    activeProject: "keep-selected",
    selectedClipIds: ["keep-selection"],
    playheadFrame: 77,
  };
  const host = {
    paths,
    pageSession: original,
    bundles: new Map([[slug, { slug, revision: 1 }]]),
    building: new Map(),
    watchProject() {},
    rebuild() {
      builds++;
      throw Error("unexpected rebuild");
    },
    bundleSummary: (b) => b,
    chat: { history: () => ({ running: null, messages: [] }) },
  };
  assert.equal(
    (await StudioHost.prototype.openProject.call(host, slug, true)).bundle
      .revision,
    1,
  );
  assert.equal(builds, 0);
  assert.deepEqual(host.pageSession, original);
  host.building.set(slug, Promise.resolve({ slug, revision: 2 }));
  assert.equal(
    (await StudioHost.prototype.openProject.call(host, slug, true)).bundle
      .revision,
    2,
  );
  assert.equal(builds, 0);
});
test("manual local render rejects edits and changed project/code before launching a renderer", async () => {
  const paths = workspacePaths(
      tempDir(join(tmpdir(), "agentcut-export-guard-")),
    ),
    { slug } = createProject(paths, { name: "Guard" }),
    state = readProjectState(paths, slug);
  for (const status of ["running", "queued"]) {
    const host = {
      chat: {
        history: () => ({
          running: status === "running" ? "turn" : null,
          messages: status === "queued" ? [{ status: "queued" }] : [],
        }),
      },
    };
    await assert.rejects(
      StudioHost.prototype.renderLocal.call(host, slug, "wide", {
        expectedProjectHash: state.projectHash,
      }),
      /edit to finish/,
    );
  }
  const host = {
    paths,
    chat: { history: () => ({ running: null, messages: [] }) },
    building: new Map(),
    bundles: new Map([[slug, { revision: 2 }]]),
  };
  await assert.rejects(
    StudioHost.prototype.renderLocal.call(host, slug, "wide", {
      expectedProjectHash: "old",
    }),
    /changed/,
  );
  await assert.rejects(
    StudioHost.prototype.renderLocal.call(host, slug, "wide", {
      expectedBundleRevision: 1,
    }),
    /code changed/,
  );
  const response = await StudioHost.prototype.handlePageRequest.call(
    {},
    "studio.render.cancel",
    { slug: "not-rendering" },
  );
  assert.deepEqual(response, { cancelled: false });
});
test("switching to a video that was built before does not wait for a build, and a check still does", async () => {
  const paths = workspacePaths(tempDir(join(tmpdir(), "agentcut-quick-open-"))),
    { slug } = createProject(paths, { name: "Quick" });
  let builds = 0;
  let finish;
  const host = {
    paths,
    bundles: new Map([[slug, { slug, revision: 5 }]]),
    building: new Map(),
    watchProject() {},
    rebuild() {
      builds++;
      return new Promise((resolve) => (finish = resolve));
    },
    bundleSummary: (b) => b,
    chat: { history: () => ({ running: null, messages: [] }) },
  };
  const open = (quick) => StudioHost.prototype.openProject.call(host, slug, false, quick);
  // The answer has the build at hand, and a build starts behind it.
  assert.equal((await open(true)).bundle.revision, 5);
  assert.equal(builds, 1);
  // While a build runs, another switch asks for one more after it and still does not wait.
  host.building.set(slug, new Promise(() => {}));
  assert.equal((await open(true)).bundle.revision, 5);
  assert.equal(builds, 2);
  // A project with no build yet waits for the one that is running.
  host.bundles.clear();
  host.building.set(slug, Promise.resolve({ slug, revision: 6 }));
  assert.equal((await open(true)).bundle.revision, 6);
  assert.equal(builds, 2);
  // Without `quick` (an agent's check, an older page) the answer waits for a new build.
  host.building.clear();
  host.bundles.set(slug, { slug, revision: 6 });
  const fresh = open(false);
  let answered = false;
  void fresh.then(() => (answered = true));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(answered, false);
  assert.equal(builds, 3);
  finish({ slug, revision: 7 });
  assert.equal((await fresh).bundle.revision, 7);
});
test("a build that produced the same code keeps its revision", () => {
  const built = { slug: "a", revision: 10, ok: true, code: "same", builtAt: 1 };
  assert.equal(sameBuild(built, { ...built, revision: 11, builtAt: 2 }).revision, 10);
  assert.equal(sameBuild(built, { ...built, revision: 11, builtAt: 2 }).builtAt, 2);
  assert.equal(sameBuild(built, { ...built, revision: 11, code: "changed" }).revision, 11);
  // A failed build keeps serving the last good code, and the page must still hear about the failure.
  assert.equal(sameBuild(built, { ...built, revision: 11, ok: false }).revision, 11);
  assert.equal(sameBuild({ ...built, ok: false }, { ...built, revision: 11 }).revision, 11);
  assert.equal(sameBuild(undefined, { ...built, revision: 11 }).revision, 11);
});
