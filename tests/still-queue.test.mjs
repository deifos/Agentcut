import assert from "node:assert/strict";
import test from "node:test";
import { queueStill, setStillsPaused } from "../lib/studio/still-queue.ts";
import { CARD_STEP, freeCardSlot } from "../lib/studio/canvas-layout.ts";

const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

test("Stills run one at a time, most urgent first, and wait while the preview plays", async () => {
  const order = [];
  let active = 0;
  const task = (name) => async () => {
    assert.equal(active, 0, "two stills ran at once");
    active++;
    await new Promise((resolve) => setTimeout(resolve, 2));
    active--;
    order.push(name);
    return name;
  };
  setStillsPaused(true);
  const background = [
    queueStill(task("rest"), "rest"),
    queueStill(task("first"), "first"),
    queueStill(task("card"), "card"),
  ];
  await settle();
  assert.deepEqual(order, []);
  assert.equal(await queueStill(task("asked")), "asked");
  await settle();
  assert.deepEqual(order, ["asked"]);
  setStillsPaused(false);
  assert.deepEqual(await Promise.all(background), ["rest", "first", "card"]);
  assert.deepEqual(order, ["asked", "card", "first", "rest"]);
  await assert.rejects(queueStill(async () => { throw new Error("no picture"); }, "rest"), /no picture/);
  assert.equal(await queueStill(task("after a failure"), "rest"), "after a failure");
});

test("A still that throws at once, or whose owner left, does not hold up the queue", async () => {
  await assert.rejects(queueStill(() => { throw new Error("threw at once"); }, "rest"), /threw at once/);
  const gone = new AbortController();
  gone.abort();
  const started = Date.now();
  const dead = Array.from({ length: 200 }, () => queueStill(async () => null, "rest", gone.signal));
  const live = queueStill(async () => "picture", "rest");
  assert.equal(await live, "picture");
  assert.deepEqual(new Set(await Promise.all(dead)), new Set([null]));
  // Two hundred idle waits would take far longer than this.
  assert.ok(Date.now() - started < 1500, `took ${Date.now() - started} ms`);
});

test("Playback that starts while a still waits for idle time sends it back in line", async () => {
  const order = [];
  const waiting = queueStill(async () => void order.push("background"), "first");
  // The job is picked and waiting for idle time: playback starts before it renders.
  setStillsPaused(true);
  await settle(60);
  assert.deepEqual(order, []);
  await queueStill(async () => void order.push("asked"));
  assert.deepEqual(order, ["asked"]);
  setStillsPaused(false);
  await waiting;
  assert.deepEqual(order, ["asked", "background"]);
});

test("A new canvas card never lands on a card that is already there", () => {
  const row = [0, 1, 2].map((column) => ({ x: column * CARD_STEP.x, y: 0 }));
  // A copy of the first card wants the spot beside it, where the second card sits.
  assert.deepEqual(freeCardSlot({ x: CARD_STEP.x, y: 0 }, row), { x: 3 * CARD_STEP.x, y: 0 });
  assert.deepEqual(freeCardSlot({ x: CARD_STEP.x, y: 0 }, [row[0]]), { x: CARD_STEP.x, y: 0 });
  // A card dragged almost onto the spot still counts as taking it. The next row does not.
  assert.deepEqual(freeCardSlot({ x: 500, y: 40 }, [{ x: 520, y: 0 }]), { x: 500 + CARD_STEP.x, y: 40 });
  assert.deepEqual(freeCardSlot({ x: 0, y: 0 }, [{ x: 0, y: CARD_STEP.y }]), { x: 0, y: 0 });
});
