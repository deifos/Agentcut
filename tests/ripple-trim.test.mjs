import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { rebaseEdit, rippleTrimEnd, updateClip } from "../lib/studio/edit.ts";

const clip = (id, from, end) => ({ id, from, duration: end - from, scene: "Beat" });
const layers = {
  version: 1,
  markers: [{ id: "m", frame: 200, label: "Drop" }],
  tracks: [
    { id: "story", name: "Story", kind: "scene", clips: [clip("a", 0, 100), clip("b", 100, 200), clip("c", 200, 300)] },
    { id: "back", name: "Background", kind: "scene", clips: [clip("rain", 0, 200), clip("sun", 200, 300)] },
  ],
};
const spans = (result) => result.layers.tracks.map((track) => track.clips.map((item) => `${item.from}-${item.from + item.duration}`).join(" "));

test("shortening a scene moves what follows", () => {
  const result = rippleTrimEnd(layers, "b", 160, 300);
  assert.equal(result.delta, -40);
  assert.equal(spans(result)[0], "0-100 100-160 160-260");
  assert.equal(result.layers.markers[0].frame, 160);
});

test("trimming a background never moves the film, however often it is trimmed", () => {
  let current = layers;
  for (const end of [199, 90, 40, 150, 200]) {
    const result = rippleTrimEnd(current, "rain", end, 300);
    assert.equal(result.delta, 0);
    assert.deepEqual(spans(result), ["0-100 100-200 200-300", `0-${end} 200-300`]);
    assert.equal(result.layers.markers[0].frame, 200);
    current = result.layers;
  }
});

test("a background dragged past the end makes the video longer", () => {
  assert.equal(rippleTrimEnd(layers, "sun", 330, 300).delta, 30);
});

const film = (...tracks) => ({ version: 1, markers: [], tracks: tracks.map((clips, i) => ({ id: `t${i}`, name: `T${i}`, kind: "scene", clips })) });

test("an overlay inside a scene is only trimmed", () => {
  const story = layers.tracks[0].clips;
  assert.equal(rippleTrimEnd(film([clip("o", 120, 180)], story), "o", 160, 300).delta, 0);
  assert.equal(rippleTrimEnd(film([clip("o", 120, 200)], story), "o", 160, 300).delta, 0);
});

test("scenes ripple with titles, transitions or a background on other tracks", () => {
  const story = layers.tracks[0].clips;
  const wipes = [clip("w1", 90, 110), clip("w2", 190, 210), clip("w3", 280, 300)];
  assert.equal(rippleTrimEnd(film(wipes, story), "b", 160, 300).delta, -40);
  // Again when the background now runs past the scene's end.
  const once = rippleTrimEnd(layers, "b", 160, 300).layers;
  assert.equal(rippleTrimEnd(once, "b", 130, 260).delta, -30);
});

test("a scene in front of several backgrounds, or before a short pause, still ripples", () => {
  const backs = film([clip("a", 0, 200), clip("c", 200, 300)], [clip("x", 0, 100), clip("y", 100, 200), clip("z", 200, 300)]);
  assert.equal(rippleTrimEnd(backs, "a", 150, 300).delta, -50);
  const pause = film([clip("a", 0, 100), clip("b", 100, 190), clip("c", 200, 300)], [clip("x", 0, 250), clip("y", 250, 300)]);
  assert.equal(rippleTrimEnd(pause, "b", 230, 300).delta, 40);
});

test("scenes spread over several tracks still ripple", () => {
  const split = film([clip("a", 0, 100), clip("c", 200, 300)], [clip("b", 100, 200)]);
  assert.deepEqual(spans(rippleTrimEnd(split, "b", 240, 300)), ["0-100 240-340", "100-240"]);
  const each = film([clip("a", 0, 100)], [clip("b", 100, 200)], [clip("c", 200, 300)]);
  assert.deepEqual(spans(rippleTrimEnd(each, "b", 160, 300)), ["0-100", "100-160", "160-260"]);
});

test("the launch reel's main scene ripples under its overlays", () => {
  const reel = JSON.parse(readFileSync(new URL("../components/site/launch-reel/layers.json", import.meta.url), "utf8"));
  const main = reel.tracks.find((track) => track.id === "scenes").clips[0];
  assert.equal(rippleTrimEnd(reel, main.id, main.from + main.duration - 41, 2000).delta, -41);
});

test("a scene under wall-to-wall titles offers the trim that moves the rest", () => {
  const titled = film([clip("t1", 0, 100), clip("t2", 100, 200), clip("t3", 200, 300)], [clip("a", 0, 200), clip("b", 200, 300)]);
  const result = rippleTrimEnd(titled, "a", 150, 300);
  assert.deepEqual([result.delta, ...spans(result)], [0, "0-100 100-200 200-300", "0-150 200-300"]);
  assert.deepEqual([result.rest.delta, ...spans(result.rest)], [-50, "0-100 100-150 150-250", "0-150 150-250"]);
  // The second title starts in the part that goes: there is no good way to move the rest.
  assert.equal(rippleTrimEnd(titled, "a", 80, 300).rest, undefined);
  assert.equal(rippleTrimEnd(layers, "b", 160, 300).rest, undefined);

  const overlay = film([clip("o", 120, 180)], layers.tracks[0].clips);
  assert.deepEqual(spans(rippleTrimEnd(overlay, "o", 160, 300).rest), ["120-160", "0-100 100-180 180-280"]);
  const backs = film([clip("b", 100, 180), clip("c", 250, 300)], [clip("x", 0, 250), clip("y", 250, 300)]);
  assert.deepEqual(spans(rippleTrimEnd(backs, "b", 150, 300).rest), ["100-150 220-270", "0-220 220-270"]);
  assert.deepEqual(spans(rippleTrimEnd(backs, "b", 230, 300).rest), ["100-230 300-350", "0-300 300-350"]);
});

test("moving the rest after a trim past the end doesn't count that length twice", () => {
  const result = rippleTrimEnd(layers, "rain", 330, 300);
  assert.equal(result.delta, 30);
  const last = Math.max(...result.rest.layers.tracks.flatMap((track) => track.clips.map((item) => item.from + item.duration)));
  assert.equal(300 + result.delta + result.rest.delta, last);
});

test("an edit goes on top of someone else's changes unless they clash", () => {
  const edited = updateClip(layers, "a", { opacity: 0.5 });
  const theirs = updateClip(updateClip(layers, "c", { from: 220 }), "a", { name: "Intro" });
  const both = rebaseEdit(layers, edited, theirs).tracks[0].clips;
  assert.deepEqual([both[0].opacity, both[0].name, both[2].from], [0.5, "Intro", 220]);
  const boxed = updateClip(layers, "a", { box: { x: 0, y: 0 } });
  const reordered = updateClip(layers, "a", { box: { y: 0, x: 0 } });
  assert.equal(rebaseEdit(boxed, updateClip(boxed, "a", { box: { x: 1, y: 0 } }), reordered).tracks[0].clips[0].box.x, 1);
  assert.equal(rebaseEdit(layers, edited, updateClip(layers, "a", { opacity: 0.2 })), null);
  assert.equal(rebaseEdit(layers, film(layers.tracks[0].clips), theirs), null, "a deleted track");
});
